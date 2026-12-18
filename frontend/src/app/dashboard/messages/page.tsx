'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSocket, useSocketEvent } from '@/lib/socket';
import { describeRequestError } from '@/lib/api/requestError';
import { downloadViaApi, openViaApi } from '@/lib/api/download';
import messagesAPI, {
  attachmentPath,
  type ChatMessage,
  type Conversation,
  type MessageAttachment,
  type MessagePerson,
} from '@/lib/api/messagesAPI';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { AuthedImage } from '@/components/ui/authed-image';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Send, Paperclip, Search, Users, X, File, Smile, Edit2, Trash2, Reply, Check, CheckCheck,
  ChevronDown, MessageSquare, Loader2,
} from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { useToast } from '@/components/ui/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { formatDate, formatTime, toDateInputValue, todayInputValue } from '@/lib/format';

const emojis = ['👍', '❤️', '😂', '😮', '😢', '🎉', '🔥', '👏'];

const initialsOf = (name: string) =>
  name.split(' ').map((n) => n[0]).join('').toUpperCase().slice(0, 2);

/** The organisation-calendar day ("YYYY-MM-DD") a message belongs to. */
const dayKeyOf = (date: string) => toDateInputValue(date);

const yesterdayKey = () => toDateInputValue(new Date(Date.now() - 86_400_000));

const formatListTime = (date: string) => {
  const key = dayKeyOf(date);
  if (key === todayInputValue()) return formatTime(date);
  if (key === yesterdayKey()) return 'Yesterday';
  return formatDate(date, 'dayMonth');
};

const dateLabel = (key: string) => {
  if (key === todayInputValue()) return 'Today';
  if (key === yesterdayKey()) return 'Yesterday';
  return formatDate(key, 'long');
};

/** Insert or replace by id, keeping the list in chronological order. */
const upsertMessage = (list: ChatMessage[], msg: ChatMessage): ChatMessage[] => {
  const at = list.findIndex((m) => m._id === msg._id);
  if (at !== -1) {
    const next = [...list];
    next[at] = msg;
    return next;
  }
  return [...list, msg].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a._id.localeCompare(b._id),
  );
};

/** One attachment: images previewed through the authenticated route, files downloaded through it. */
function AttachmentView({
  messageId,
  attachment,
  own,
  onError,
}: {
  messageId: string;
  attachment: MessageAttachment;
  own: boolean;
  onError: (error: unknown) => void;
}) {
  if (!attachment._id) {
    return <span className="text-sm opacity-80">{attachment.name}</span>;
  }
  const path = attachmentPath(messageId, attachment._id);

  if (attachment.type?.startsWith('image/')) {
    return (
      <button
        type="button"
        className="block"
        onClick={() => openViaApi(path).catch(onError)}
        aria-label={`Open ${attachment.name}`}
      >
        <AuthedImage
          src={path}
          alt={attachment.name}
          className="max-w-xs rounded-lg"
          fallback={<span className="text-sm underline">{attachment.name}</span>}
        />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => downloadViaApi(path, attachment.name).catch(onError)}
      className={`flex items-center gap-2 hover:underline ${own ? 'text-primary-foreground' : 'text-primary'}`}
    >
      <File className="h-4 w-4" />
      <span className="text-sm">{attachment.name}</span>
    </button>
  );
}

export default function MessagesPage() {
  const { user } = useAuth();
  const myId = user?._id ?? (user as { id?: string } | null)?.id ?? '';
  const { toast } = useToast();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConv, setSelectedConv] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);

  const [newMessage, setNewMessage] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [filePreviews, setFilePreviews] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);

  const [people, setPeople] = useState<MessagePerson[]>([]);
  const [peopleError, setPeopleError] = useState(false);
  const [showUserDropdown, setShowUserDropdown] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [convSearchQuery, setConvSearchQuery] = useState('');

  const [emojiFor, setEmojiFor] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [deleting, setDeleting] = useState<ChatMessage | null>(null);
  const [deletePending, setDeletePending] = useState(false);

  const [typingUsers, setTypingUsers] = useState<Set<string>>(new Set());
  const [onlineUsers, setOnlineUsers] = useState<Set<string>>(new Set());

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);
  // Socket handlers are registered once; they read the open conversation here.
  const selectedRef = useRef<string | null>(null);
  // Appending (new or sent messages) scrolls to the bottom; prepending older
  // history must leave the reader where they were.
  const stickToBottom = useRef(true);

  useEffect(() => { selectedRef.current = selectedConv; }, [selectedConv]);

  const reportError = useCallback((error: unknown, title = 'Something went wrong') => {
    toast({ title, description: describeRequestError(error, 'Try again.'), variant: 'destructive' });
  }, [toast]);

  const fetchConversations = useCallback(async () => {
    try {
      setConversations(await messagesAPI.conversations());
    } catch (error) {
      reportError(error, 'Could not load conversations');
    }
  }, [reportError]);

  const markRead = useCallback(async (convId: string) => {
    try {
      await messagesAPI.markRead(convId);
      setConversations((prev) => prev.map((c) => (c._id === convId ? { ...c, unreadCount: 0 } : c)));
    } catch {
      // The unread badge stays until the next successful read; nothing else depends on it.
    }
  }, []);

  useEffect(() => { fetchConversations(); }, [fetchConversations]);

  // Open a conversation: its newest page, then mark it read.
  useEffect(() => {
    if (!selectedConv) return;
    let cancelled = false;
    setMessages([]);
    setHasOlder(false);
    setTypingUsers(new Set());
    setEditingMsg(null);
    setReplyingTo(null);
    setLoadingThread(true);
    stickToBottom.current = true;
    messagesAPI.page(selectedConv)
      .then((page) => {
        if (cancelled) return;
        setMessages(page.messages);
        setHasOlder(page.hasMore);
        markRead(selectedConv);
      })
      .catch((error) => { if (!cancelled) reportError(error, 'Could not load messages'); })
      .finally(() => { if (!cancelled) setLoadingThread(false); });
    return () => { cancelled = true; };
  }, [selectedConv, markRead, reportError]);

  const loadOlder = async () => {
    if (!selectedConv || loadingOlder || messages.length === 0) return;
    setLoadingOlder(true);
    stickToBottom.current = false;
    try {
      const page = await messagesAPI.page(selectedConv, messages[0]._id);
      setMessages((prev) => [...page.messages.filter((m) => !prev.some((p) => p._id === m._id)), ...prev]);
      setHasOlder(page.hasMore);
    } catch (error) {
      reportError(error, 'Could not load older messages');
    } finally {
      setLoadingOlder(false);
    }
  };

  useEffect(() => {
    if (stickToBottom.current) messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // People picker for a new conversation, searched on the server.
  useEffect(() => {
    if (!showUserDropdown) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const found = await messagesAPI.people(searchQuery.trim(), 20);
        if (!cancelled) {
          setPeople(found.filter((p) => p._id !== myId));
          setPeopleError(false);
        }
      } catch {
        if (!cancelled) setPeopleError(true);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [showUserDropdown, searchQuery, myId]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowUserDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (files.length === 0) return;
    const previews = files.map((file) => (file.type.startsWith('image/') ? URL.createObjectURL(file) : ''));
    setFilePreviews(previews);
    return () => previews.forEach((url) => url && URL.revokeObjectURL(url));
  }, [files]);

  // ── Live updates. Events carry ids; the message itself is fetched. ─────────
  const refreshMessage = useCallback(async (messageId: string) => {
    try {
      const msg = await messagesAPI.get(messageId);
      if (msg.conversationId === selectedRef.current) setMessages((prev) => upsertMessage(prev, msg));
    } catch {
      // Gone or no longer visible; the next page load reflects that.
    }
  }, []);

  useSocketEvent<{ messageId: string; conversationId: string; senderId: string }>('newMessage', (data) => {
    if (data.conversationId === selectedRef.current) {
      stickToBottom.current = true;
      refreshMessage(data.messageId);
      // Arrived while the reader has this conversation open and in view.
      if (data.senderId !== myId && document.visibilityState === 'visible') markRead(data.conversationId);
    }
    fetchConversations();
  }, [myId, refreshMessage, markRead, fetchConversations]);

  const onMessageChanged = useCallback((data: { messageId: string; conversationId: string }) => {
    if (data.conversationId === selectedRef.current) refreshMessage(data.messageId);
  }, [refreshMessage]);
  useSocketEvent('messageReaction', onMessageChanged, [onMessageChanged]);
  useSocketEvent('messageUpdated', onMessageChanged, [onMessageChanged]);
  useSocketEvent('messageDeleted', onMessageChanged, [onMessageChanged]);

  useSocketEvent<{ conversationId: string; userId: string }>('messagesRead', (data) => {
    if (data.userId === myId) {
      setConversations((prev) => prev.map((c) => (c._id === data.conversationId ? { ...c, unreadCount: 0 } : c)));
      return;
    }
    if (data.conversationId !== selectedRef.current) return;
    const readAt = new Date().toISOString();
    setMessages((prev) => prev.map((m) => (
      m.sender?._id === myId && !m.readBy?.some((r) => r.user === data.userId)
        ? { ...m, readBy: [...(m.readBy ?? []), { user: data.userId, readAt }] }
        : m
    )));
  }, [myId]);

  useSocketEvent('conversationCreated', () => { fetchConversations(); }, [fetchConversations], true);

  useSocketEvent<{ userId: string; conversationId: string }>('userTyping', ({ userId, conversationId }) => {
    if (conversationId === selectedRef.current) setTypingUsers((prev) => new Set(prev).add(userId));
  }, []);
  useSocketEvent<{ userId: string }>('userStoppedTyping', ({ userId }) => {
    setTypingUsers((prev) => { const n = new Set(prev); n.delete(userId); return n; });
  }, []);
  useSocketEvent<string>('userOnline', (userId) => setOnlineUsers((prev) => new Set(prev).add(userId)), []);
  useSocketEvent<string>('userOffline', (userId) => {
    setOnlineUsers((prev) => { const n = new Set(prev); n.delete(userId); return n; });
  }, []);

  // ── Actions ────────────────────────────────────────────────────────────────
  const startConversation = async (personId: string) => {
    try {
      const conv = await messagesAPI.startConversation(personId);
      setShowUserDropdown(false);
      setSearchQuery('');
      await fetchConversations();
      setSelectedConv(conv._id);
    } catch (error) {
      reportError(error, 'Could not start the conversation');
    }
  };

  const stopTyping = () => {
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    if (selectedConv) getSocket()?.emit('stopTyping', { conversationId: selectedConv });
  };

  const handleTyping = () => {
    if (!selectedConv) return;
    getSocket()?.emit('typing', { conversationId: selectedConv });
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(stopTyping, 2000);
  };

  const resetComposer = () => {
    setNewMessage('');
    setFiles([]);
    setFilePreviews([]);
    setReplyingTo(null);
    setEditingMsg(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const submit = async () => {
    if (!selectedConv || sendingRef.current) return;
    const text = newMessage.trim();
    if (!editingMsg && !text && files.length === 0) return;
    if (editingMsg && !text && !(editingMsg.attachments?.length)) return;

    // A ref as well as state: Enter pressed twice before the re-render would
    // otherwise send the message twice.
    sendingRef.current = true;
    setSending(true);
    try {
      if (editingMsg) {
        const updated = await messagesAPI.edit(editingMsg._id, text);
        setMessages((prev) => upsertMessage(prev, updated));
      } else {
        const form = new FormData();
        form.append('conversationId', selectedConv);
        form.append('content', text);
        if (replyingTo) form.append('replyTo', replyingTo._id);
        files.forEach((file) => form.append('attachments', file));
        stickToBottom.current = true;
        const sent = await messagesAPI.send(form);
        setMessages((prev) => upsertMessage(prev, sent));
      }
      resetComposer();
      stopTyping();
      fetchConversations();
    } catch (error) {
      // The draft stays in the box so nothing typed is lost.
      reportError(error, editingMsg ? 'Message not updated' : 'Message not sent');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const react = async (messageId: string, emoji: string) => {
    setEmojiFor(null);
    try {
      const updated = await messagesAPI.react(messageId, emoji);
      setMessages((prev) => upsertMessage(prev, updated));
    } catch (error) {
      reportError(error, 'Could not add the reaction');
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeletePending(true);
    try {
      await messagesAPI.remove(deleting._id);
      await refreshMessage(deleting._id);
      if (editingMsg?._id === deleting._id) resetComposer();
      setDeleting(null);
    } catch (error) {
      reportError(error, 'Could not delete the message');
    } finally {
      setDeletePending(false);
    }
  };

  const beginEdit = (msg: ChatMessage) => {
    setReplyingTo(null);
    setFiles([]);
    setEditingMsg(msg);
    setNewMessage(msg.content);
  };

  // ── Derived ────────────────────────────────────────────────────────────────
  const selectedConversation = conversations.find((c) => c._id === selectedConv);
  const otherUser = selectedConversation?.participants.find((p) => p._id !== myId);
  const isOnline = !!otherUser && onlineUsers.has(otherUser._id);
  const titleOf = (conv?: Conversation) => {
    if (!conv) return '';
    if (conv.isGroup) return conv.groupName || 'Group';
    return conv.participants.find((p) => p._id !== myId)?.name || 'Conversation';
  };

  const groupedMessages = useMemo(() => {
    const groups: Record<string, ChatMessage[]> = {};
    messages.forEach((msg) => {
      const key = dayKeyOf(msg.createdAt);
      (groups[key] ??= []).push(msg);
    });
    return groups;
  }, [messages]);

  const filteredConversations = conversations.filter((conv) =>
    titleOf(conv).toLowerCase().includes(convSearchQuery.toLowerCase()),
  );

  const canSubmit = !sending && (
    editingMsg
      ? !!newMessage.trim() || !!editingMsg.attachments?.length
      : !!newMessage.trim() || files.length > 0
  );

  return (
    <>
      <PageShell className="flex h-[calc(100vh-4rem)] flex-col">
        <div className="flex flex-1 min-h-0 flex-col gap-6">
          <PageHeader
            title="Messages"
            description="Chat with your team in real time"
            icon={MessageSquare}
          />

          <div className="flex flex-1 min-h-0 gap-4">
            <Card className="w-80 p-4 flex flex-col">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">Conversations</h2>
                <div className="relative" ref={dropdownRef}>
                  <Button size="sm" onClick={() => setShowUserDropdown(!showUserDropdown)}>
                    <Users className="w-4 h-4 mr-2" />
                    New
                    <ChevronDown className="w-4 h-4 ml-2" />
                  </Button>
                  {showUserDropdown && (
                    <div className="absolute right-0 top-full mt-2 w-72 bg-card rounded-lg shadow-lg border border-border z-50">
                      <div className="p-3 border-b border-border">
                        <div className="relative">
                          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                          <Input
                            placeholder="Search people..."
                            className="pl-9"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            aria-label="Search people to message"
                          />
                        </div>
                      </div>
                      <div className="max-h-64 overflow-y-auto">
                        {people.map((person) => (
                          <button
                            type="button"
                            key={person._id}
                            className="w-full text-left p-3 hover:bg-muted flex items-center gap-3 transition-colors"
                            onClick={() => startConversation(person._id)}
                          >
                            <div className="w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-sm font-semibold">
                              {initialsOf(person.name)}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="font-medium text-sm truncate">{person.name}</div>
                              <div className="text-xs text-muted-foreground truncate">{person.email}</div>
                            </div>
                          </button>
                        ))}
                        {peopleError && (
                          <div className="p-4 text-center text-error text-sm">Could not load people. Try again.</div>
                        )}
                        {!peopleError && people.length === 0 && (
                          <div className="p-4 text-center text-muted-foreground text-sm">No people found</div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="mb-4">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    placeholder="Search conversations..."
                    className="pl-9"
                    value={convSearchQuery}
                    onChange={(e) => setConvSearchQuery(e.target.value)}
                    aria-label="Search conversations"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto space-y-1">
                {filteredConversations.map((conv) => {
                  const other = conv.participants.find((p) => p._id !== myId);
                  const otherOnline = !conv.isGroup && !!other && onlineUsers.has(other._id);
                  return (
                    <button
                      type="button"
                      key={conv._id}
                      className={`w-full text-left p-3 rounded transition-colors ${selectedConv === conv._id ? 'bg-accent border-l-4 border-primary' : 'hover:bg-muted'}`}
                      onClick={() => setSelectedConv(conv._id)}
                    >
                      <div className="flex items-center gap-3">
                        <div className="relative">
                          <div className="w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-semibold">
                            {initialsOf(titleOf(conv))}
                          </div>
                          {otherOnline && (
                            <div className="absolute bottom-0 right-0 w-3 h-3 bg-success rounded-full border-2 border-background"></div>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex justify-between items-start">
                            <span className="font-medium text-sm truncate">{titleOf(conv)}</span>
                            {conv.lastMessageAt && (
                              <span className="text-xs text-muted-foreground ml-2">
                                {formatListTime(conv.lastMessageAt)}
                              </span>
                            )}
                          </div>
                          {(conv.unreadCount ?? 0) > 0 && (
                            <div className="flex items-center gap-2 mt-1">
                              <span className="bg-primary text-primary-foreground text-xs rounded-full px-2 py-0.5 font-medium">
                                {conv.unreadCount}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
                {filteredConversations.length === 0 && (
                  <p className="p-4 text-center text-sm text-muted-foreground">No conversations yet</p>
                )}
              </div>
            </Card>

            <Card className="flex-1 flex flex-col min-w-0">
              {selectedConv ? (
                <>
                  <div className="p-4 border-b border-border flex items-center justify-between bg-card">
                    <div className="flex items-center gap-3">
                      <div className="relative">
                        <div className="w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-semibold">
                          {initialsOf(titleOf(selectedConversation))}
                        </div>
                        {isOnline && !selectedConversation?.isGroup && (
                          <div className="absolute bottom-0 right-0 w-3 h-3 bg-success rounded-full border-2 border-background"></div>
                        )}
                      </div>
                      <div>
                        <h3 className="font-semibold">{titleOf(selectedConversation)}</h3>
                        {!selectedConversation?.isGroup && (
                          <p className="text-xs text-muted-foreground">{isOnline ? 'Online' : 'Offline'}</p>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-muted">
                    {hasOlder && (
                      <div className="flex justify-center">
                        <Button size="sm" variant="outline" onClick={loadOlder} disabled={loadingOlder}>
                          {loadingOlder && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                          Load Older Messages
                        </Button>
                      </div>
                    )}
                    {loadingThread && (
                      <div className="flex justify-center py-6 text-muted-foreground">
                        <Loader2 className="h-5 w-5 animate-spin" />
                      </div>
                    )}

                    {Object.entries(groupedMessages).map(([date, msgs]) => (
                      <div key={date}>
                        <div className="flex items-center justify-center my-4">
                          <span className="bg-card px-3 py-1 rounded-full text-xs text-muted-foreground shadow-sm">
                            {dateLabel(date)}
                          </span>
                        </div>
                        {msgs.map((msg, idx) => {
                          const isOwn = msg.sender?._id === myId;
                          const showAvatar = idx === 0 || msgs[idx - 1].sender?._id !== msg.sender?._id;
                          const isRead = !!msg.readBy?.some((r) => r.user !== msg.sender?._id);
                          const isDeleted = !!msg.deletedAt;

                          return (
                            <div key={msg._id} className={`flex gap-2 mb-6 ${isOwn ? 'justify-end' : 'justify-start'} group`}>
                              {!isOwn && (
                                <div className="w-8">
                                  {showAvatar && (
                                    <div className="w-8 h-8 rounded-full bg-secondary text-secondary-foreground flex items-center justify-center text-xs font-semibold">
                                      {initialsOf(msg.sender?.name || '')}
                                    </div>
                                  )}
                                </div>
                              )}

                              <div className={`max-w-md ${isOwn ? 'items-end' : 'items-start'} flex flex-col`}>
                                {msg.replyTo && (
                                  <div className="text-xs bg-card px-3 py-1 rounded-t-lg border-l-2 border-primary mb-1">
                                    <div className="font-semibold">{msg.replyTo.sender?.name}</div>
                                    <div className="truncate text-muted-foreground">
                                      {msg.replyTo.deletedAt ? 'Message deleted' : msg.replyTo.content}
                                    </div>
                                  </div>
                                )}

                                <div
                                  className={`${isOwn ? 'bg-primary text-primary-foreground' : 'bg-card text-foreground'} rounded-2xl px-4 py-2 shadow-sm relative`}
                                >
                                  {!isOwn && showAvatar && (
                                    <div className="text-xs font-semibold mb-1 text-primary">{msg.sender?.name}</div>
                                  )}

                                  {isDeleted ? (
                                    <div className="italic opacity-75">This message was deleted</div>
                                  ) : (
                                    msg.content && <div className="break-words whitespace-pre-wrap">{msg.content}</div>
                                  )}

                                  {!isDeleted && msg.attachments?.map((att, i) => (
                                    <div key={att._id ?? i} className="mt-2">
                                      <AttachmentView
                                        messageId={msg._id}
                                        attachment={att}
                                        own={isOwn}
                                        onError={(error) => reportError(error, 'Could not open the attachment')}
                                      />
                                    </div>
                                  ))}

                                  <div className="flex items-center gap-2 mt-1">
                                    <span className={`text-xs ${isOwn ? 'opacity-80' : 'text-muted-foreground'}`}>
                                      {formatTime(msg.createdAt)}
                                      {msg.editedAt && !isDeleted ? ' · edited' : ''}
                                    </span>
                                    {isOwn && !isDeleted && (
                                      <span className="opacity-80" aria-label={isRead ? 'Read' : 'Sent'}>
                                        {isRead ? <CheckCheck className="w-3 h-3" /> : <Check className="w-3 h-3" />}
                                      </span>
                                    )}
                                  </div>

                                  {!isDeleted && msg.reactions && msg.reactions.length > 0 && (
                                    <div className="flex gap-1 mt-2 flex-wrap">
                                      {Object.entries(
                                        msg.reactions.reduce<Record<string, number>>((acc, r) => {
                                          acc[r.emoji] = (acc[r.emoji] || 0) + 1;
                                          return acc;
                                        }, {})
                                      ).map(([emoji, count]) => (
                                        <button
                                          type="button"
                                          key={emoji}
                                          className="bg-muted text-foreground px-2 py-0.5 rounded-full text-xs hover:bg-accent"
                                          onClick={() => react(msg._id, emoji)}
                                        >
                                          {emoji} {count}
                                        </button>
                                      ))}
                                    </div>
                                  )}

                                  {!isDeleted && (
                                    <div className="absolute -bottom-7 right-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex gap-1">
                                      <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => setReplyingTo(msg)} aria-label="Reply">
                                        <Reply className="w-3 h-3" />
                                      </Button>
                                      <div className="relative">
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          className="h-6 px-2"
                                          onClick={() => setEmojiFor(emojiFor === msg._id ? null : msg._id)}
                                          aria-label="React"
                                        >
                                          <Smile className="w-3 h-3" />
                                        </Button>
                                        {emojiFor === msg._id && (
                                          <div className="absolute bottom-8 right-0 bg-card border border-border shadow-lg rounded-lg p-2 flex gap-1 z-10">
                                            {emojis.map((emoji) => (
                                              <button
                                                type="button"
                                                key={emoji}
                                                className="hover:scale-125 transition text-lg"
                                                onClick={() => react(msg._id, emoji)}
                                                aria-label={`React with ${emoji}`}
                                              >
                                                {emoji}
                                              </button>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                      {/* Only the sender may edit or delete; the server refuses anyone else. */}
                                      {isOwn && (
                                        <>
                                          <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => beginEdit(msg)} aria-label="Edit">
                                            <Edit2 className="w-3 h-3" />
                                          </Button>
                                          <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => setDeleting(msg)} aria-label="Delete">
                                            <Trash2 className="w-3 h-3" />
                                          </Button>
                                        </>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ))}

                    {typingUsers.size > 0 && (
                      <div className="flex items-center gap-2 text-muted-foreground text-sm">
                        <div className="flex gap-1">
                          <span className="w-2 h-2 bg-muted-foreground rounded-full animate-bounce"></span>
                          <span className="w-2 h-2 bg-muted-foreground rounded-full animate-bounce" style={{ animationDelay: '0.2s' }}></span>
                          <span className="w-2 h-2 bg-muted-foreground rounded-full animate-bounce" style={{ animationDelay: '0.4s' }}></span>
                        </div>
                        <span>typing...</span>
                      </div>
                    )}

                    <div ref={messagesEndRef} />
                  </div>

                  <div className="p-4 border-t border-border bg-card">
                    {(replyingTo || editingMsg) && (
                      <div className="mb-2 bg-muted p-2 rounded-lg flex items-center justify-between">
                        <div className="text-sm min-w-0">
                          <div className="font-semibold text-primary">
                            {editingMsg ? 'Editing your message' : `Replying to ${replyingTo?.sender?.name}`}
                          </div>
                          <div className="text-muted-foreground truncate">{(editingMsg ?? replyingTo)?.content}</div>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            if (editingMsg) setNewMessage('');
                            setEditingMsg(null);
                            setReplyingTo(null);
                          }}
                          aria-label={editingMsg ? 'Cancel editing' : 'Cancel reply'}
                        >
                          <X className="w-4 h-4" />
                        </Button>
                      </div>
                    )}

                    {files.length > 0 && (
                      <div className="mb-2 flex gap-2 flex-wrap">
                        {files.map((f, i) => (
                          <div key={`${f.name}-${i}`} className="relative group">
                            {f.type.startsWith('image/') && filePreviews[i] ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={filePreviews[i]} alt={f.name} className="w-20 h-20 object-cover rounded-lg" />
                            ) : (
                              <div className="w-20 h-20 bg-muted rounded-lg flex items-center justify-center" title={f.name}>
                                <File className="w-8 h-8 text-muted-foreground" />
                              </div>
                            )}
                            <button
                              type="button"
                              className="absolute -top-2 -right-2 bg-destructive text-destructive-foreground rounded-full w-5 h-5 flex items-center justify-center opacity-0 group-hover:opacity-100 transition"
                              onClick={() => {
                                setFiles(files.filter((_, idx) => idx !== i));
                                setFilePreviews(filePreviews.filter((_, idx) => idx !== i));
                              }}
                              aria-label={`Remove ${f.name}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex gap-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        className="hidden"
                        aria-label="Choose files to attach"
                        onChange={(e) => setFiles(Array.from(e.target.files || []).slice(0, 5))}
                      />
                      <Button
                        size="icon"
                        variant="outline"
                        onClick={() => fileInputRef.current?.click()}
                        className="shrink-0"
                        disabled={!!editingMsg || sending}
                        aria-label="Attach files"
                      >
                        <Paperclip className="w-4 h-4" />
                      </Button>
                      <Input
                        value={newMessage}
                        onChange={(e) => {
                          setNewMessage(e.target.value);
                          handleTyping();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            submit();
                          }
                        }}
                        placeholder={editingMsg ? 'Edit your message...' : 'Type a message...'}
                        aria-label={editingMsg ? 'Edit your message' : 'Message'}
                        maxLength={5000}
                        className="flex-1"
                      />
                      <Button onClick={submit} className="shrink-0" disabled={!canSubmit} aria-label={editingMsg ? 'Save' : 'Send'}>
                        {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : editingMsg ? <Check className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                      </Button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground">
                  <div className="w-24 h-24 rounded-full bg-muted flex items-center justify-center mb-4">
                    <Send className="w-12 h-12 text-muted-foreground" />
                  </div>
                  <h3 className="text-xl font-semibold mb-2">Your Messages</h3>
                  <p className="text-sm">Select a conversation to start messaging</p>
                </div>
              )}
            </Card>
          </div>
        </div>
      </PageShell>

      <AlertDialog open={!!deleting} onOpenChange={(open) => { if (!open && !deletePending) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this message?</AlertDialogTitle>
            <AlertDialogDescription>
              Everyone in the conversation will see that a message was deleted. Its text and attachments are removed and cannot be recovered.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletePending}>Keep Message</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); confirmDelete(); }}
              disabled={deletePending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deletePending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
