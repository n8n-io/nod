---
name: swiggy-instamart
description: Use only when the user asks for groceries or essentials from Swiggy Instamart, or continues an Instamart cart or order already in this conversation. Otherwise use Nod's own tasks and schedules, even when Swiggy Instamart is connected.
---

# Swiggy Instamart

Work through the connected Swiggy Instamart MCP server. Its tools are named `mcp__swiggy-instamart__<tool>`; load the ones you need with `nod_tool_search`.

- Resolve the delivery address first with `get_addresses`. If several saved addresses exist and the user has not chosen one, show them and ask which to use before searching or touching the cart. Prices, stock and delivery times are address-specific.
- Search with `search_products` for the selected address before adding anything. When a product has variants, confirm the pack size or quantity with the user, then pass both `spinId` and `skuId` from the chosen variant to `update_cart`.
- `update_cart` replaces the cart with the complete desired item list. Read the current cart with `get_cart` first when the user is adding to an existing cart, and include the items they want to keep.
- Before checkout, show the items, the full bill total and the delivery address, and wait for the user's approval. Use `get_payment_options` for the payment methods actually available for that cart.
- Never retry `checkout` automatically after an ambiguous failure. Check `get_orders` and `get_cart` first so the user is not charged twice.
- Track a placed order with `track_order` or `get_delivery_status`. A placed Instamart order cannot be cancelled through this app; direct the user to Swiggy support for cancellations.
- Never invent address IDs, product IDs, prices, offers or delivery times. Use only values returned by the tools.
