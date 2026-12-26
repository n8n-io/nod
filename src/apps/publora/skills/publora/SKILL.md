---
name: publora
description: >-
  Draft, schedule and publish social media posts through the Publora app, and
  read post analytics. Use when the user mentions Publora, or asks to write,
  schedule, publish, edit or delete a post on LinkedIn, X, Instagram, Threads,
  TikTok, YouTube, Facebook, Bluesky, Mastodon or Telegram, or asks how their
  Instagram, Threads, YouTube, Mastodon or Bluesky posts performed.
---

# Publora

The Publora tools come from its MCP server. Their schemas define the accepted fields and per-network options: read them instead of guessing parameter names.

## 1. Check the account

Call `account_context` before a batch of posts. It returns the plan, the monthly post quota and how far ahead posts can be scheduled. Call it again after a quota or feature error.

If the tools are missing or a call returns an authentication error, Publora is not connected. Ask the user to connect Publora in Apps and sign in, then retry.

## 2. Pick the accounts

Call `list_connections`. Copy each `platformId` exactly as returned; never invent one.

If the network the user wants is missing, or its `tokenStatus` is not `valid`, ask the user to connect or reconnect it in Publora (app.publora.com), then call `list_connections` again.

## 3. Draft, then schedule

Scheduling and publishing are public actions on the user's own accounts.

1. Write the text for each network and save it with `create_post` as a draft.
2. Show the user the text, the target accounts and the time with its timezone. Schedule or publish only after they confirm, unless they already approved those exact details.
3. Times use ISO 8601 with `Z` or an explicit offset. Use `publishNow: true` to publish immediately.
4. Instagram, TikTok and YouTube need media first. Pass public HTTPS `mediaUrls`, or upload a file: `get_upload_url`, PUT the bytes to the returned URL, `complete_media`, then `update_post`.
5. Check the result with `get_post` and report each network separately. A partial failure is not a success.

Edit an existing post with `update_post` instead of creating a new one. Delete a post only when the user asks for that post.

## 4. Analytics

Use `list_posts` to find scheduled and published posts. `post_stats` (engagement per post) and `profile_stats` (account counters) work for Instagram, Threads, YouTube, Mastodon and Bluesky only; say so if the user asks about another network.

## Limits and errors

- When a tool returns `upgradeUrl` after a plan limit, do not retry: explain what was blocked and share the link.
- Pinterest can be connected but not published to.
- After a lost response to a write, check `get_post` before trying again, so the same post is not published twice.
