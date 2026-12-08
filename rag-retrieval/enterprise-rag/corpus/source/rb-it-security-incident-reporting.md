---
id: rb-it-security-incident-reporting
title: "RB-IT-204: Security Incident Reporting"
type: runbook
format: md
department: Security
access: [employee]
version: 3
effectiveDate: 2026-02-01
owner: Security Operations
---

# RB-IT-204: Security Incident Reporting

**Owner:** Security Operations · **Last reviewed:** February 1, 2026

POL-IT-001 requires every employee to report a suspected security incident **within 1 hour** of noticing it. When in doubt, report. You will never get in trouble for a report made in good faith, even if it turns out to be nothing.

## What counts as an incident

- A phishing email you clicked, opened an attachment from, or entered a password into
- An MFA prompt you didn't start
- A lost or stolen laptop, phone, security key or badge
- Customer or employee data sent to the wrong person
- Malware warnings, or a device behaving strangely (pop-ups, encryption ransom notes)
- Someone asking for passwords, gift cards or urgent payments while pretending to be a leader or supplier
- A supplier telling you they have had a breach
- Card skimmers or tampered point-of-sale devices in a store

## How to report

| Situation | Do this |
| --- | --- |
| Suspicious email you did **not** interact with | Click **Report Phish** in the mail toolbar. That's it. |
| Anything else | Call the Security hotline at extension **4911** or +1 541 555 0191 (24 hours), **and** email security@fernhill.example |
| Lost or stolen device outside office hours | Call +1 541 555 0191, then file a police report if stolen |
| Store payment device tampering | Stop using the device, call extension 4911, tell the store manager |

Give us: what happened, when, which device or account, what data might be involved, and what you have done so far.

## What to do right away

1. **Don't** turn off an infected laptop — disconnect it from Wi-Fi and leave it on.
2. **Do** change your password if you entered it on a suspicious page (RB-IT-202).
3. **Don't** forward a phishing email to colleagues to warn them; Security will do that.
4. **Don't** try to investigate yourself or contact an attacker.
5. **Do** keep the email, text or file — evidence matters.

## Severity levels

| Level | Example | Response |
| --- | --- | --- |
| **SEV-1** | Ransomware spreading; confirmed theft of customer or payment data; e-commerce site down due to attack | Incident Response Plan activated; CEO and General Counsel notified within 2 hours |
| **SEV-2** | Compromised account with access to Confidential data; lost unencrypted device | Security lead engaged within 30 minutes |
| **SEV-3** | Clicked phishing link, no credentials entered; lost encrypted laptop | Handled within 1 business day |
| **SEV-4** | Reported phishing with no interaction; policy question | Handled within 3 business days |

Security sets the severity after triage. You'll receive an incident number (format **SEC-2026-0000**) to reference.

## After reporting

Security may ask you to hand over a device or join a short call. Personal data incidents are reviewed by Legal for any notification duties. Lost hardware is replaced via IT-REQ-04 (RB-IT-203).
