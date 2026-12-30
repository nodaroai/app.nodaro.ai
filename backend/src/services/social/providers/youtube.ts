import { youtubePublisher } from "../platforms/youtube.js"
import type { SocialProvider } from "./types.js"

const REVOKE_TIMEOUT_MS = 5_000

export const youtubeProvider: SocialProvider = {
  id: "youtube",
  label: "YouTube",
  connectKind: "oauth2",
  category: "social",
  editor: "normal",
  capabilities: {
    schedule: true,
    comment: false,
    media: ["video"],
    refresh: "real",
  },
  requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  setupHint: "oauth-flow#youtube",
  oauth: {
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scopes: [
      "https://www.googleapis.com/auth/youtube.upload",
      "https://www.googleapis.com/auth/youtube.readonly",
    ],
    clientId: () => process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: () => process.env.GOOGLE_CLIENT_SECRET || "",
    // Google only issues refresh tokens with offline access + forced consent.
    decorateAuthParams: (params) => {
      params.set("access_type", "offline")
      params.set("prompt", "consent")
    },
  },
  async fetchUserInfo(accessToken) {
    const res = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    const data = (await res.json()) as {
      items?: Array<{ id: string; snippet: { title: string; thumbnails?: { default?: { url?: string } } } }>
    }
    if (!res.ok) throw new Error("YouTube did not return the channel. Try connecting again.")
    const channel = data.items?.[0]
    if (!channel) throw new Error("No YouTube channel found.")
    return {
      id: channel.id,
      username: channel.snippet.title,
      avatarUrl: channel.snippet.thumbnails?.default?.url,
      metadata: { channel_id: channel.id },
    }
  },
  async revokeAccess(token) {
    const res = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
    })
    if (res.ok) return
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    // Already revoked or expired: there is nothing left to end.
    if (body.error === "invalid_token") return
    throw new Error(`Google answered ${res.status}`)
  },
  publisher: youtubePublisher,
}
