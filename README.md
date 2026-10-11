# Flutter service tracker

*Automatically synced with your [v0.dev](https://v0.dev) deployments*

[![Deployed on Vercel](https://img.shields.io/badge/Deployed%20on-Vercel-black?style=for-the-badge&logo=vercel)](https://vercel.com/anshs-projects-abe2a22d/v0-flutter-service-tracker)
[![Built with v0](https://img.shields.io/badge/Built%20with-v0.dev-black?style=for-the-badge)](https://v0.dev/chat/projects/k0z4bg5VZzL)

## Overview

This repository will stay in sync with your deployed chats on [v0.dev](https://v0.dev).
Any changes you make to your deployed app will be automatically pushed to this repository from [v0.dev](https://v0.dev).

## Deployment

Your project is live at:

**[https://vercel.com/anshs-projects-abe2a22d/v0-flutter-service-tracker](https://vercel.com/anshs-projects-abe2a22d/v0-flutter-service-tracker)**

## Build your app

Continue building your app on:

**[https://v0.dev/chat/projects/k0z4bg5VZzL](https://v0.dev/chat/projects/k0z4bg5VZzL)**

## How It Works

1. Create and modify your project using [v0.dev](https://v0.dev)
2. Deploy your chats from the v0 interface
3. Changes are automatically pushed to this repository
4. Vercel deploys the latest version from this repository

## WhatsApp inbox (master admin)

The master admin dashboard has a **WhatsApp** tab showing every message SmartCare sends (automatic notifications and templates sent from the inbox) and every message received on the business number, linked to the matching firm, customer, staff member or service center. All of its API routes (`/api/master-admin/whatsapp/*`) are restricted to the `masterAdmin` role.

Meta's webhook must point at `https://<domain>/api/whatsapp/webhook` (subscribe to the `messages` field). Environment variables:

| Variable | Purpose |
| --- | --- |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | Sending (already used by notifications) |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | Lists templates and renders the full text of sent templates |
| `WHATSAPP_VERIFY_TOKEN` | Any string; entered in Meta's webhook settings |
| `WHATSAPP_APP_SECRET` | Verifies `X-Hub-Signature-256`; required in production |
| `WHATSAPP_REDACTED_TEMPLATES` | Optional, comma-separated templates whose values are hidden in the inbox (default: none, so OTP codes are visible) |
| `WHATSAPP_GRAPH_BASE_URL` | Optional; point at a fake Graph API for local testing |

## Dev notes: local test replica set

Transactions need a MongoDB replica set. `scripts/dev/start-test-replset.sh [start|stop|status]` runs a
separate single-node replica set on port 27018 (data in `.tmp/mongo-rs`, override with `MONGO_RS_DBPATH`;
`MONGO_RS_PORT` / `MONGO_RS_NAME` also configurable). It never touches the default mongod on 27017.
Test URI: `mongodb://127.0.0.1:27018/?replicaSet=rs0` (use a throwaway DB name, never production).
