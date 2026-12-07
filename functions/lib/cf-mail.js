/** Signup mail goes through the journal-mail Worker, which holds the send binding. */

export async function sendCloudflareMail(env, { to, bcc, subject, html, text }) {
  if (!env.JOURNAL_MAIL_URL || !env.MAIL_HOOK) throw new Error('mail not configured')
  const res = await fetch(env.JOURNAL_MAIL_URL, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.MAIL_HOOK}`,
      'content-type': 'application/json',
      'user-agent': 'journal-mail/1.0',
    },
    body: JSON.stringify({ to, bcc, subject, html, text }),
  })
  if (!res.ok) throw new Error(`mail ${res.status}`)
}
