/** Cloudflare Email Sending. Letters leave as newsletter@gokhanturhan.com. */

const FROM = { address: 'newsletter@gokhanturhan.com', name: 'Journal by Gökhan Turhan' }
const REPLY = 'contact@gokhan.vc'

export async function sendCloudflareMail(env, { to, bcc, subject, html, text }) {
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) {
    throw new Error('mail not configured')
  }
  const payload = {
    from: FROM,
    to,
    reply_to: REPLY,
    subject,
    html,
    text,
  }
  if (bcc && bcc.length) payload.bcc = bcc
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/email/sending/send`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
  )
  if (!res.ok) throw new Error(`mail ${res.status}`)
  const body = await res.json().catch(() => null)
  if (!body?.success) throw new Error('mail rejected')
}
