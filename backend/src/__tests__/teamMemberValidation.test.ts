/**
 * Unit cover for the team-member write-boundary checks. These are the guards
 * that stop a `javascript:` URL reaching an href, an absent array wiping a
 * stored one, and payroll fields being written without the permission — all of
 * which were live defects, so they are pinned here.
 */
import {
  isSafeHttpUrl,
  validateSocialProfiles,
  validateSkills,
  validateProfileSubdocuments,
  isPrivilegedTeamMemberEditor,
  pickAllowedFields,
} from '../controllers/teamMemberController';

describe('isSafeHttpUrl', () => {
  it.each([
    'https://example.com/profile',
    'http://example.com',
    'https://linkedin.com/in/someone?ref=1',
  ])('accepts %s', url => {
    expect(isSafeHttpUrl(url)).toBe(true);
  });

  it.each([
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html;base64,PHNjcmlwdD4=',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'not a url',
    '',
  ])('rejects %s', url => {
    expect(isSafeHttpUrl(url)).toBe(false);
  });
});

describe('validateSocialProfiles', () => {
  it('accepts an absent object', () => {
    expect(validateSocialProfiles(undefined)).toBeNull();
  });

  it('accepts http(s) links and blank values', () => {
    expect(
      validateSocialProfiles({ linkedin: 'https://linkedin.com/in/x', twitter: '', portfolio: null }),
    ).toBeNull();
  });

  it('rejects a script URL on any key', () => {
    expect(validateSocialProfiles({ portfolio: 'javascript:alert(1)' }))
      .toMatch(/portfolio must be a valid http\(s\) URL/);
    expect(validateSocialProfiles({ linkedin: 'javascript:alert(1)' }))
      .toMatch(/linkedin must be a valid http\(s\) URL/);
  });

  it('rejects a non-object', () => {
    expect(validateSocialProfiles('https://example.com')).toMatch(/must be an object/);
    expect(validateSocialProfiles(['https://example.com'])).toMatch(/must be an object/);
  });
});

describe('validateSkills', () => {
  it('accepts a well-formed array', () => {
    expect(validateSkills([{ name: 'React', proficiency: 'expert' }])).toBeNull();
  });

  it('accepts an empty array', () => {
    expect(validateSkills([])).toBeNull();
  });

  it('rejects a non-array', () => {
    expect(validateSkills({ name: 'React' })).toMatch(/must be an array/);
  });

  it('rejects a missing name or an unknown proficiency', () => {
    expect(validateSkills([{ proficiency: 'expert' }])).toMatch(/needs a name/);
    expect(validateSkills([{ name: 'React', proficiency: 'wizard' }])).toMatch(/proficiency/);
  });
});

describe('validateProfileSubdocuments', () => {
  it('rejects an explicitly undefined skills key rather than letting it wipe the array', () => {
    expect(validateProfileSubdocuments({ skills: undefined })).toMatch(/must be an array/);
  });

  it('ignores keys that are simply not present', () => {
    expect(validateProfileSubdocuments({ phone: '999' })).toBeNull();
  });

  it('surfaces a bad social link', () => {
    expect(validateProfileSubdocuments({ socialProfiles: { twitter: 'javascript:1' } }))
      .toMatch(/twitter/);
  });
});

describe('isPrivilegedTeamMemberEditor', () => {
  it('always allows root', () => {
    expect(isPrivilegedTeamMemberEditor({ role: 'root' })).toBe(true);
  });

  it('allows a holder of update_salary', () => {
    expect(isPrivilegedTeamMemberEditor({ role: 'custom', permissions: ['update_salary'] })).toBe(true);
  });

  it('refuses a user with no relevant permission', () => {
    expect(isPrivilegedTeamMemberEditor({ role: 'custom', permissions: ['view_team_members'] })).toBe(false);
    expect(isPrivilegedTeamMemberEditor({ role: 'custom' })).toBe(false);
    expect(isPrivilegedTeamMemberEditor(null)).toBe(false);
  });

  it('does not honour permission names that are not in the catalog', () => {
    // These two were the previous gate and exist nowhere in constants/permissions.ts.
    expect(isPrivilegedTeamMemberEditor({ role: 'custom', permissions: ['edit_team_member_payroll'] })).toBe(false);
    expect(isPrivilegedTeamMemberEditor({ role: 'custom', permissions: ['manage_team_members'] })).toBe(false);
  });
});

describe('pickAllowedFields', () => {
  it('keeps only whitelisted keys', () => {
    const out = pickAllowedFields({ phone: '1', salary: 999, __proto__: 'x' } as any, ['phone']);
    expect(out).toEqual({ phone: '1' });
  });

  it('does not invent keys that were absent', () => {
    expect(pickAllowedFields({}, ['phone', 'address'])).toEqual({});
  });
});
