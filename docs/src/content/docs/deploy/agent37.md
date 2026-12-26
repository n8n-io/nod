---
title: Deploy on Agent37
description: Use a community deployment guide to run Nod on an Agent37 VM, with managed HTTPS, continuous operation, and external backups.
sidebar:
  label: Agent37 (community guide)
  order: 7
---

Use this community guide to run Nod on a persistent [Agent37](https://www.agent37.com/) VM with its own HTTPS address.

:::note[Contributor-tested setup]
A contributor who works at Agent37 ran the checks on this page on 2026-12-24.
The checks don't establish long-term reliability.
:::

The `agent37-ubuntu` VM uses Ubuntu 26.04 and includes Docker Engine, Compose, Git, and OpenSSL. This setup uses two vCPUs, 8 GB of memory, and a 50 GB disk, which is Nod's suggested starting size. Browser tasks and local models can need more capacity.

## Check the cost

Rates checked on 2026-12-24. Check the current [VM prices](https://www.agent37.com/docs/agents-api/vm-instances#sizing-and-price) before creating a machine.

Agent37 charges by the minute from a prepaid balance. This VM costs about US$0.03 per hour while it runs, or US$0.72 per day. Model providers charge separately.

A stopped VM still costs about US$0.13 per day for its disk. Delete the VM to end its charges.

Adding a card gives a new account US$5 credit. Your first top-up also turns on automatic top-up, which buys the same amount again when the balance falls below half of it. Review or turn it off under **Billing** before a disposable test.

:::caution[Keep a balance]
If the balance runs out, Agent37 pauses the VM and Nod stops. After 30 days without a top-up, it deletes the VM and its data.
:::

## Install Nod

1. Create an [Agent37 API key](https://www.agent37.com/dashboard/cloud/api-keys) and set it as `AGENT37_API_KEY` in your terminal. Then create the VM:

   ```sh title="Your computer"
   curl -X POST https://api.agent37.com/v1/instances \
     -H "Authorization: Bearer $AGENT37_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "name": "nod",
       "template": "agent37-ubuntu",
       "type": "vm",
       "resources": { "cpu": 2, "memory": 8, "disk": 50 },
       "auto_sleep": false,
       "public_ports": [{ "port": 8080, "prefix": "nod" }]
     }'
   ```

   The response contains the VM's `id`. Nod's address will be `https://nod-<id>.agent37.app`. With automatic sleep off, Nod can run schedules when no client is open.

2. [Set up SSH](https://www.agent37.com/docs/agents-api/ssh) once with `npx agent37 ssh setup`, then connect with `ssh <id>.agent37.app`.
3. Follow steps 1 and 2 of [Build from source](/deploy/self-host/#build-from-source) on the VM. Before step 3, set the public address in `.env`:

   ```sh title=".env"
   NOD_PUBLIC_URL=https://nod-<id>.agent37.app
   ```

   Then run step 3. Skip step 4's SSH tunnel. The first build took five to 13 minutes in the contributor's tests.

4. Start a small proxy in front of Nod. Replace `<id>` with your VM's `id`:

   ```sh title="VM"
   docker run -d --name nod-proxy --restart unless-stopped --network host \
     caddy:2.11.7-alpine caddy reverse-proxy \
     --from :8080 --to 127.0.0.1:4310 \
     --header-up "Host: nod-<id>.agent37.app"
   ```

   Agent37 handles HTTPS and forwards requests to port 8080 with an internal `Host` header. Nod only accepts its own public address, so the proxy puts that address back.

5. Open `https://nod-<id>.agent37.app` and enter `NOD_AUTH_TOKEN` from `.env`. Finish onboarding to connect your own model provider.

Keep Nod's `https` profile off. This setup needs no separate domain or firewall rule.

The address is public. Nod's server token controls access.

## What the contributor checked

The checks used Nod commit `06ac45b1` on two VMs of this size. The contributor ran the commands on the VMs through Agent37's [exec API](https://www.agent37.com/docs/agents-api/exec), not SSH.

- The source build completed and every container was healthy.
- The HTTPS address opened Nod. API access without a token, or with a wrong token, returned HTTP 401.
- Port 4310 did not answer from outside the VM.
- With a model connected, Nod ran a Python program in its workspace, saved the result, and read it back.
- Nod opened a website in its browser, selected a button, and read the next page. Chat output arrived while a task ran.
- After a VM restart, Nod answered again in 12 seconds with its conversation, files, and schedules. The proxy started by itself.
- A backup restored the same data into a fresh installation on the second VM. Nod completed a new task there, and a schedule ran on time almost three hours later with no client open.

## Back up outside the VM

Follow Nod's [backup procedure](/deploy/server-operations/#back-up) and keep an encrypted copy outside the VM.

After you restore into a new VM, set its own address in `.env` and start the proxy with that address.

## Remove a disposable installation

Check that you can restore your backup first. This command deletes the VM and its disk:

```sh title="Your computer"
curl -X DELETE https://api.agent37.com/v1/instances/<id> \
  -H "Authorization: Bearer $AGENT37_API_KEY"
```

## Related resources

- [Deploy and operate](/deploy/)
- [Choose a cloud server](/deploy/providers/)
