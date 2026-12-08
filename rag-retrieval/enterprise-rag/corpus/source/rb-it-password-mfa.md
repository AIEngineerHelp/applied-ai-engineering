---
id: rb-it-password-mfa
title: "RB-IT-202: Password Reset and MFA"
type: runbook
format: md
department: IT
access: [employee]
version: 3
effectiveDate: 2026-02-01
owner: IT Service Desk
---

# RB-IT-202: Password Reset and MFA

**Owner:** IT Service Desk · **Last reviewed:** February 1, 2026

## Password rules (from POL-IT-001)

- Minimum **14 characters**. A passphrase of four or more random words works well.
- No forced periodic changes. Change it immediately if you think someone else knows it.
- The account locks for **30 minutes** after **10 failed attempts**.
- Your new password cannot match any of your last 12.

## Reset a forgotten password (self-service)

1. Go to **passwords.fernhill.example** from any browser, or click **Forgot password?** on the Fernhill sign-in page.
2. Enter your Fernhill email address.
3. Approve the verification in **Fernhill Verify** or tap your security key.
4. Choose a new password and confirm it.
5. On a company laptop that is off the office network, connect to FernGate VPN within 24 hours so the laptop picks up the new password. Until then, sign in to the laptop with the old password.

You must have enrolled Fernhill Verify or a security key to use self-service. If you haven't, or you have lost your phone, go to **Lost MFA device** below.

## Unlock a locked account

Wait 30 minutes and try again, or reset your password through self-service — resetting also unlocks the account.

## Set up MFA

1. Install **Fernhill Verify** from your phone's app store (company phones have it already).
2. On a computer, sign in to **mysecurity.fernhill.example** → **Add method** → **Fernhill Verify**.
3. Scan the QR code with the app.
4. Add a **second method** — a hardware security key (request one from Self Service; free) or Fernhill Verify on a second device. Two methods mean you will not be locked out if you lose one.

SMS codes are not an approved method. The Service Desk can enable SMS temporarily, for up to **7 days**, while you replace a phone.

## New phone

Before wiping your old phone: mysecurity.fernhill.example → **Move Fernhill Verify to a new device**. Scan the QR code with the new phone.

## Lost MFA device

1. Call the Service Desk at extension **4357** or +1 541 555 0199.
2. The agent verifies your identity with a video call and your manager's confirmation. **We will never ask for your password.**
3. The agent issues a **temporary access pass** valid for 8 hours, which you use to register a new method.
4. If the phone was a company phone or contained Fernhill data, also report it as lost under RB-IT-204 within 1 hour.

## Unexpected MFA prompts

If you receive a Fernhill Verify prompt you didn't start, **deny it** and press **Report** in the app. Then change your password. Repeated prompts mean someone has your password.

## Escalation

Service Portal **it.fernhill.example** (category *Accounts → Password/MFA*), extension 4357, or the walk-up IT Bar on Level 2 at Alder Bay HQ (8:00–17:00 Pacific).
