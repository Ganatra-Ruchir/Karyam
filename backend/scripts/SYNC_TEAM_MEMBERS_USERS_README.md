# Team Member-User Synchronization Migration

## Overview
This migration script ensures that all team members have corresponding user accounts and that they are properly linked.

## Problem Statement
- All team members should be users (they need login credentials)
- Not all users are team members (some might be system users)
- Some team members were created without user accounts
- Some team members have user accounts but aren't linked properly

## What This Script Does

### 1. Finds Team Members Without User Accounts
- Scans all team members in the database
- Identifies team members with no `userId` field

### 2. Creates or Links User Accounts
- **If user exists with same email**: Links the existing user to the team member
- **If no user exists**: Creates a new user account with:
  - Name: `{firstName} {lastName}`
  - Email: Team Member's email
  - Password: `Team Member@123` (default)
  - Role: `custom`
  - Status: Matches team member status

### 3. Reports Statistics
- Number of user accounts created
- Number of existing users linked
- Number of errors encountered
- Number of users without team member records

## How to Run

### Prerequisites
- MongoDB connection configured in `.env`
- Backend dependencies installed

### Steps

1. **Navigate to backend directory**:
   ```bash
   cd backend
   ```

2. **Run the migration script**:
   ```bash
   node scripts/syncTeamMembersAndUsers.js
   ```

3. **Review the output**:
   - Check how many users were created
   - Check how many users were linked
   - Note any errors

### Example Output
```
✅ Connected to MongoDB

📊 Found 15 team members without user accounts

✨ Created user account for team member EMP0001 (john.doe@company.com)
🔗 Linked team member EMP0002 to existing user jane.smith@company.com
✨ Created user account for team member EMP0003 (bob.wilson@company.com)
...

📈 Migration Summary:
   ✅ User accounts created: 10
   🔗 Existing users linked: 5
   ❌ Errors: 0
   ℹ️  Users without team member records: 3

💡 Default password for new users: Team Member@123
   Users should change their password on first login

✅ Disconnected from MongoDB
```

## After Migration

### For Administrators
1. Inform team members about their new user accounts
2. Share the default password: `Team Member@123`
3. Instruct team members to change their password on first login

### For Team Members
1. Login with your email and password: `Team Member@123`
2. Change your password immediately after first login

## Automated User Creation (Going Forward)

The team member creation process has been updated to automatically:
1. Check if a user exists with the team member's email
2. Create a user account if it doesn't exist
3. Link the user account to the team member record

This ensures all new team members automatically get user accounts.

## User Management View

The User Management page now shows:
- All users in the system
- Team Member ID badge (if user has an team member record)
- "No Team Member" badge (if user doesn't have an team member record)

This provides a unified view of users and team members.

## Troubleshooting

### Error: "User already exists"
- This means a user with that email already exists
- The script will link the existing user to the team member
- No action needed

### Error: "Duplicate key error"
- This means there's a conflict in the database
- Check if multiple team members have the same email
- Resolve the duplicate emails manually

### Users Without Team Member Records
- These are system users (admins, managers, etc.)
- They don't need team member records
- This is normal and expected

## Safety

- The script is **non-destructive**
- It only creates new records or updates links
- It never deletes data
- Safe to run multiple times (idempotent)

## Support

If you encounter issues:
1. Check the error messages in the output
2. Verify MongoDB connection
3. Check for duplicate emails in team members
4. Review the logs for specific error details
