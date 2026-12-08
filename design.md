# Stitch UI Design Brief

## Copy-and-paste prompt for Stitch

Design a polished, responsive web UI for **Internal File Share**, a private file-sharing portal used by employees on an organization's internal network. This is a team-based file and folder management tool, not a public cloud drive: do not invent public share links, external guests, or consumer storage features.

Create a cohesive product design with these screens:

1. **Sign in** — username or email and password fields, a clear primary sign-in action, and a link to create an account.
2. **Create account** — username, email, password, and optional team selection. Clearly explain that new accounts remain pending until an administrator approves them and assigns a role/team. Include success, validation, and error states.
3. **File browser** — a clear app header with product name, current user and role, logout, and management navigation only for authorized roles. Show the current team/folder, breadcrumb navigation, search, an upload-files action, and a create-folder action when the user's access allows writing. Present files and folders in a readable table with name/type, owner, modified date, size, and access status. Provide row actions appropriate to permissions, such as open, download, rename or delete where supported. Include empty, loading, upload-in-progress, and error states.
4. **Folder sharing dialog** — allow authorized team leads or administrators to grant a team member either read-only or read-and-write access, show existing grants, explain that folder grants are inherited by subfolders and files, and offer a clear revoke action. Make permission levels easy to distinguish.
5. **Management screens** — provide role-aware views. Administrators can manage users, approve pending signups, assign teams and roles, manage teams, set maximum access policies for roles, and review activity logs. Reporting managers can manage their group and review relevant activity without administrator-only policy controls. Keep permissions visible but avoid showing controls the current role cannot use.

Use realistic but fictional sample data for one team such as “Product” and a few folders and files. Make access status and pending approval states explicit. Never display real user credentials, private files, or secret configuration.

### Visual direction

- Calm, modern, trustworthy internal-tool aesthetic; professional rather than playful.
- Light neutral page background, white content surfaces, dark slate text, and a restrained blue primary accent. Use green for approved/success, amber for pending, and red only for destructive or error states.
- Clear typography hierarchy, generous spacing, subtle borders, modest corner radii, and minimal shadows.
- Prioritize file names and actions; keep tables scannable and use consistent, simple icons.
- Use status badges with text as well as color so meaning is never color-only.
- Ensure strong contrast, visible keyboard focus, readable labels, adequately sized controls, and accessible dialog behavior.
- Desktop-first dashboard that adapts cleanly to narrow screens: collapse navigation, keep primary actions reachable, and let wide tables scroll or switch to stacked rows without hiding key information.

Generate the file browser as the primary screen and keep the sign-in, signup, sharing dialog, and management views visually consistent with it. Show realistic interaction states, but do not assume permissions the signed-in role does not have. The result should feel implementable as a React web application.

## Product and permission notes

- Files and folders are stored by the server and organized beneath team folders.
- Users can upload multiple files, create folders, download, and delete according to their access.
- New signups are pending until an administrator approves them and assigns a role and team.
- Administrators manage users, teams, activity, and role access policies. Infra users have broad file access but no user-management controls.
- Team leads have write access within their own team and can grant access to eligible team members.
- Senior, junior, and intern users can access only explicitly granted folders; their effective access is capped by administrator-controlled role policy.
- Folder grants inherit to subfolders and files. Clearly distinguish “Read only” from “Read & write.”
- The app also includes reporting-manager group management. Show management navigation and controls only to roles allowed to use them.
- Do not imply that every user can share, upload, create, or delete. Reflect permission-aware actions in the design.

## Suggested Stitch workflow

1. Paste the prompt above into Stitch to generate the initial design.
2. Refine the file browser first, then ask Stitch to generate the other screens using the same design system.
3. Ask for focused revisions, for example: “Make the table easier to scan at laptop width” or “Show the pending approval state more clearly.”
4. Export or reference the designs while implementing the UI, checking that the final behavior follows the app's role and access rules.
