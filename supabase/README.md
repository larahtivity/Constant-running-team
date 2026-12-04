# Supabase setup

## Current project status

The initial schema in `migrations/20261203230000_initial_schema.sql` has been
applied to the Supabase project **Constant** (`jydspnzgrdefnmokreeq`). It
created the app tables, row-level security policies, image buckets, and signup
trigger. The browser app now uses Supabase Auth and reads/writes profiles,
team data, training plans, race results, coaching notes, admin audit records,
and singlet designs. Singlet and member profile images use Supabase Storage.

Do not run the initial migration again; it is not designed to be reapplied.
The browser uses only the project's public publishable key. Never add a
`service_role` key to the website.

## Apply the initial schema to a new Supabase project only

1. Sign in to the Supabase dashboard and open your project.
2. Open **SQL Editor**, create a new query, and paste in the migration file.
3. Review it, then run it once. Do not run it a second time; migrations create
   named types, triggers, and policies that are not intended to be recreated.
4. Confirm the tables exist under **Table Editor**: `profiles`,
   `member_profiles`, `member_goals`, `training_plans`, `race_events`,
   `coach_notes`, `admin_audit`, `singlet_designs`, `singlet_names`, and
   `singlet_metadata`.
5. Confirm the `singlet-designs` and `member-photos` buckets exist under
   **Storage**.

## Provision the first administrator

In **Authentication → Users**, choose **Add user → Create new user**. Enter an
email address you control and a new, unique password. If Supabase offers an
**Auto confirm user** option, enable it for this account; otherwise confirm the
address from your inbox. Never send the password in chat.

The signup trigger creates the profile with the `member` role. After the user
appears in the list, open **SQL Editor** and run the following, replacing the
email with the one you just used:

```sql
update public.profiles as p
set role = 'admin',
    username = 'lordvin_paredes',
    display_name = 'Lordvin Paredes'
from auth.users as u
where p.id = u.id
  and lower(u.email) = lower('YOUR_EMAIL')
returning p.id, p.username, p.display_name, p.role;
```

The SQL Editor runs with trusted database privileges. Never put a
`service_role` key in browser code or expose it in a public repository.
Do not reuse credentials shared in earlier chat messages; reset them and use a
unique password.

## Connect and deploy the website

1. In Supabase, open **Authentication → URL Configuration**.
2. Set **Site URL** to the website's deployed HTTPS URL. Add that URL to
   **Redirect URLs** too; password reset links return to the website.
3. If email confirmation is enabled, new users must confirm their email before
   signing in. Set up Supabase Auth email delivery before inviting users.
4. Deploy the HTML, `script.js`, `style.css`, and the `assets` folder together
   to any static HTTPS host. Keep their relative paths unchanged. Do not deploy
   only the HTML file.
5. Open the deployed site, sign in with the provisioned Supabase admin, and
   check that the cloud sync status reports successful synchronization after
   edits. Test with a separate member account before inviting the team.

Cloud changes are queued in this browser and retried at the next sign-in if an
immediate sync fails. Keep the site open until the sync status confirms success.
Legacy local-storage accounts and password hashes are not imported; users must
sign up with Supabase Auth. Old browser backups can contain legacy credentials
and should be kept private. The app's new cloud-backup format does not export
passwords and does not create or delete Auth accounts.

## Account management

- Members can request password reset links using **Forgot password?** on the
  sign-in form. The redirect URL must be present in Supabase's URL allow-list.
- Admins can deactivate or reactivate accounts through the app. Permanently
  delete Auth users in **Supabase → Authentication → Users**; the database
  profile and associated records cascade-delete with the Auth user.
- The app's data-clear action removes team profiles, plans, race results, and
  coaching notes, but intentionally leaves Auth accounts and the audit log.
- User sign-up depends on Supabase email-confirmation and rate-limit settings.
  Configure these under **Authentication** before public launch.
