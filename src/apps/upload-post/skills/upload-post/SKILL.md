---
name: upload-post
description: >-
  Publish, schedule and analyze social media posts through the Upload-Post app.
  Use when the user mentions Upload-Post, or asks to post, schedule or
  cross-post a video, photo, carousel or text to TikTok, Instagram, YouTube,
  LinkedIn, X, Facebook, Threads, Pinterest, Reddit, Bluesky or Google
  Business, check a post's status, read post analytics, or answer comments and
  DMs on their connected social accounts.
---

# Upload-Post

The Upload-Post tools come from its MCP server. Their current schemas define the accepted fields and per-network options: read them instead of guessing parameter names.

## 1. Check the connection

Call `get_account_info` first. It confirms the connection and returns the account's `plan`.

- If the tools are missing or it returns an authentication error, Upload-Post is not connected yet. Ask the user to connect Upload-Post in Apps and sign in, then retry.
- `plan` `Default` is the free plan. It has a monthly upload allowance and cannot publish to TikTok. If the user wants TikTok, say so before preparing the post.

## 2. Resolve the profile

Call `list_users`. Upload-Post groups social accounts under profiles (one per brand or client), and almost every upload, analytics, comment and DM tool takes the profile name as `user`.

- Never invent a profile name. With one profile, use it. With several, ask which one before anything that writes.
- If there is no profile, or the network the user wants is not connected or needs reconnecting, call `get_connect_link`, give the user its `connect_url`, ask them to say when they are done, and call `list_users` again. Do not publish to a network that is not connected.

## 3. Publish

Publishing and scheduling are public actions on the user's own accounts.

1. Prepare the exact caption or title per network, the media, the target networks and the time (or now).
2. Show that plan to the user and publish only after they confirm, unless they already approved those exact details.
3. Use `upload_video`, `upload_photos`, `upload_text` or `upload_document`. A public HTTPS media URL can go straight to the upload tool. For a workspace file, call `create_media_upload`, PUT the raw bytes to the returned `upload_url` with the same Content-Type and size you declared, call `complete_media_upload`, and pass its `media_url` to the upload tool. Never show upload URLs to the user.
4. Uploads are asynchronous and return a `request_id`. Check `get_status` about every 10 seconds, for up to about 15 minutes, until `status` is `completed`, `failed` or `retryable`. `pending_approval` means the post waits for a team approval: stop checking and tell the user.
5. Report each network's result separately, with the post URL when there is one. A partial failure is not a success.

After a timeout, check `get_status` or `get_history` before trying again, so the same post is not published twice. Use `list_scheduled`, `edit_scheduled` and `cancel_scheduled` for posts that are not out yet.

## 4. Other work

- Analytics: `get_analytics`, `get_post_analytics`, `get_total_impressions`, `get_best_times`.
- Comments and DMs: read with `get_post_comments` and `list_dm_conversations`. Replies, deletions, hides and DMs are visible to other people, so confirm the exact text and target first.
- Anything that spends money (phone numbers, paid messages, ads) or deletes data (profiles, posts, webhooks) needs the user's explicit confirmation of that exact action.

## Limits and errors

- When a tool returns `upgrade_url` or `next_step` (monthly allowance used up, TikTok on the free plan), do not retry: relay the message and the link.
- X has a daily allowance per plan. Past it, reads return stored data (`from_snapshot`) and posting fails with `x_daily_budget_reached` until 00:00 UTC. Tell the user.
- Summarize errors by their `error_code` and message.
