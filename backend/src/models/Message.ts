import mongoose, { Document, Schema } from 'mongoose';

export interface IMessage extends Document {
  conversationId: mongoose.Types.ObjectId;
  sender: mongoose.Types.ObjectId;
  content: string;
  attachments?: Array<{
    _id?: mongoose.Types.ObjectId;
    url: string;
    name: string;
    type: string;
    size: number;
  }>;
  reactions?: Array<{
    user: mongoose.Types.ObjectId;
    emoji: string;
  }>;
  readBy?: Array<{
    user: mongoose.Types.ObjectId;
    readAt: Date;
  }>;
  replyTo?: mongoose.Types.ObjectId;
  /** Set when the sender changes the text. */
  editedAt?: Date;
  /** Set when the sender deletes it; the text and files are gone, the slot stays. */
  deletedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const messageSchema = new Schema<IMessage>(
  {
    conversationId: {
      type: Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      index: true,
    },
    sender: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    content: {
      type: String,
      trim: true,
      maxlength: 5000,
    },
    attachments: [{
      url: String,
      name: String,
      // A field literally called `type` must be declared as `{ type: String }`;
      // bare `type: String` makes Mongoose read the whole subdocument as a String
      // and every message with an attachment failed to save.
      type: { type: String },
      size: Number,
    }],
    reactions: [{
      user: {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
      emoji: String,
    }],
    readBy: [{
      user: {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
      readAt: {
        type: Date,
        default: Date.now,
      },
    }],
    replyTo: {
      type: Schema.Types.ObjectId,
      ref: 'Message',
    },
    editedAt: { type: Date },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

// Newest-first paging within a conversation; _id breaks ties in the same millisecond.
messageSchema.index({ conversationId: 1, createdAt: -1, _id: -1 });

const Message = mongoose.model<IMessage>('Message', messageSchema);

export default Message;
