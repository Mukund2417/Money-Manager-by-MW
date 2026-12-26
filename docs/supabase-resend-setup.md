# Send Money Manager by MW Auth email with Resend

Supabase's built-in sender is for testing and currently allows 2 emails per hour. Connecting Resend uses Supabase's custom SMTP settings; the Resend key stays in Supabase and does not go into the website code or GitHub.

## 1. Set up a sender domain in Resend

1. Create/sign in to Resend at <https://resend.com>.
2. Open **Domains** and add a domain you own. The `pages.dev` website address is owned by Cloudflare, so it cannot be used as a sender domain unless you control DNS for it. Use a domain you control, or use Resend's testing sender only for testing to your own verified address.
3. Add the DNS records Resend gives you (including the sending/DKIM records) at the DNS host for that domain. Wait for Resend to show the domain as verified.
4. In Resend, create an API key with permission to send email from that verified domain. Copy it once and keep it private.

## 2. Enter SMTP details in Supabase

Open the Money Manager by MW project in Supabase Dashboard → **Authentication → Settings → SMTP Settings** (the exact menu label may appear as **SMTP**). Enable custom SMTP and enter:

| Supabase field | Value |
| --- | --- |
| Sender email | An address at your verified domain, such as `no-reply@yourdomain.com` |
| Sender name | `Money Manager by MW` |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | Your Resend API key (`re_...`) |

Save the SMTP settings. Do not add this key to `site/js/config.js`, `.dev.vars`, source code, or GitHub Actions. Supabase sends confirmation and password-reset emails using this server-side SMTP configuration.

## 3. Raise Supabase's email rate limit carefully

In Supabase, open **Authentication → Rate Limits** and adjust the email-sending limit after custom SMTP is enabled. The built-in provider's current limit is 2 emails/hour. Supabase documents a 30 emails/hour default when custom SMTP is configured in the Dashboard; you can choose another limit there, but Resend's own account limits and sending reputation still apply. Start with a modest limit and raise it only when needed.

Do not disable email confirmation to work around limits. Configure CAPTCHA in Supabase if signup spam becomes a concern.

## 4. Test it

Use a test email address to create an account, confirm the email, and request one password reset. Check **Resend → Emails/Logs** if delivery fails. Check the Supabase Auth logs and verify the sender domain and DNS if Supabase reports an SMTP error. Keep the site's allowed redirect URL set to `https://money-manager-by-mw.pages.dev/**`.

References:

- <https://supabase.com/docs/guides/auth/auth-smtp>
- <https://supabase.com/docs/guides/auth/rate-limits>
- <https://resend.com/docs/dashboard/smtp/introduction>
