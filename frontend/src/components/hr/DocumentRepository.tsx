"use client";

import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import TeamMemberPicker from '@/components/hr/TeamMemberPicker';
import MemberDocuments from '@/components/team-members/MemberDocuments';
import { teamMembersAPI } from '@/lib/api/teamMembersAPI';

/**
 * HR's document repository: pick any team member (searched on the server, so
 * nobody beyond the first page is out of reach) and work with their stored
 * documents. What each viewer may do — upload, verify, delete — is decided by
 * their permissions in MemberDocuments and enforced again by the API.
 */
export default function DocumentRepository({ teamMemberId }: { teamMemberId?: string }) {
  const [selected, setSelected] = useState<string | null>(teamMemberId ?? null);
  const [ownId, setOwnId] = useState<string | null>(null);

  useEffect(() => {
    if (teamMemberId) setSelected(teamMemberId);
  }, [teamMemberId]);

  // Knowing the viewer's own record keeps the Verify action off their own documents.
  useEffect(() => {
    let cancelled = false;
    teamMembersAPI
      .getMe()
      .then((me: { _id?: string } | null) => !cancelled && setOwnId(me?._id ?? null))
      .catch(() => !cancelled && setOwnId(null));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-6">
      {!teamMemberId && (
        <Card>
          <CardHeader>
            <CardTitle>Document Repository</CardTitle>
            <CardDescription>Choose a team member to see and manage their documents.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="max-w-md space-y-2">
              <Label htmlFor="documentRepositoryMember">Team member</Label>
              <TeamMemberPicker
                id="documentRepositoryMember"
                value={selected}
                onChange={(id) => setSelected(id)}
                includeInactive
                clearable
                placeholder="Search team members"
              />
            </div>
          </CardContent>
        </Card>
      )}

      {selected && (
        <MemberDocuments
          key={selected}
          teamMemberId={selected}
          mode="staff"
          isOwnRecord={!!ownId && ownId === selected}
        />
      )}
    </div>
  );
}
