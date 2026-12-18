import mongoose, { Document, Schema } from 'mongoose';

/**
 * A named group of team members reporting to one manager.
 *
 * Until now the system had no concept of a team at all: `TeamMember.manager`
 * recorded a single reporting line and nothing collected people into a group,
 * so "the Manager's team" could not be listed, shown, or reported on. This is
 * that missing entity.
 *
 * Deliberate shape, pending the open questions in the UAT report:
 *   - a manager MAY hold more than one team (nothing here forbids it), and
 *   - a person MAY sit in more than one team.
 * Neither is restricted, because restricting is the change that is hard to undo
 * once teams exist; the unique index is on the team's own name only.
 */
export interface ITeam extends Document {
  name: string;
  description?: string;
  /** The manager. Stored as a TeamMember so the team lists like its members do. */
  manager: mongoose.Types.ObjectId;
  members: mongoose.Types.ObjectId[];
  /**
   * What each member does on this team, keyed by their id.
   *
   * `members` stays the authoritative roster and this only annotates it: a
   * member with no entry simply has no stated role. The server drops entries
   * for anybody not in `members` on write, so the two cannot drift into
   * listing a role for someone who has left the team.
   */
  memberRoles?: { member: mongoose.Types.ObjectId; role: string }[];
  /** The project this team is formed around, if it is formed around one. */
  project?: mongoose.Types.ObjectId;
  department?: mongoose.Types.ObjectId;
  isActive: boolean;
  createdBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const teamSchema = new Schema<ITeam>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120, unique: true },
    description: { type: String, trim: true, maxlength: 1000 },
    manager: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
    members: [{ type: Schema.Types.ObjectId, ref: 'TeamMember', index: true }],
    memberRoles: [
      {
        _id: false,
        member: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
        role: { type: String, trim: true, maxlength: 120, required: true },
      },
    ],
    project: { type: Schema.Types.ObjectId, ref: 'Project', index: true },
    department: { type: Schema.Types.ObjectId, ref: 'Department' },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

teamSchema.index({ manager: 1, isActive: 1 });

export default mongoose.model<ITeam>('Team', teamSchema);
