---
id: rb-it-vpn-setup
title: "RB-IT-201: FernGate VPN Setup and Troubleshooting"
type: runbook
format: md
department: IT
access: [employee]
version: 4
effectiveDate: 2026-03-02
owner: IT Service Desk
---

# RB-IT-201: FernGate VPN Setup and Troubleshooting

**Owner:** IT Service Desk · **Last reviewed:** March 2, 2026 · **Client version:** FernGate 5.2

FernGate is the VPN client for reaching internal systems (Fernhill People, Fernhill Expense, file shares, the warehouse dashboards) from outside a Fernhill office. Company laptops ship with FernGate installed. You do **not** need the VPN for email, chat or Fernhill Assist.

## Set up

1. Open **Self Service** and install or update **FernGate VPN** to version 5.2 or later.
2. Launch FernGate. In **Gateway**, choose the nearest one:
   - `vpn-us.fernhill.example` — Alder Bay, Reno, all U.S. stores
   - `vpn-ca.fernhill.example` — Toronto
   - `vpn-eu.fernhill.example` — London and anyone travelling in Europe
3. Click **Connect** and sign in with your Fernhill email and password.
4. Approve the push in **Fernhill Verify** (match the two-digit number on screen).
5. The shield icon turns green. Connection takes up to 20 seconds.

The device certificate is installed automatically and renews every 12 months. If it expires you will see VPN-412.

## Error codes

| Code | Meaning | Fix |
| --- | --- | --- |
| **VPN-809** | The tunnel could not be established because the network blocks the VPN ports (UDP 500 and 4500). Common on hotel, airport and café Wi-Fi. | Settings → Protocol → **Secure fallback (TCP 443)**, then reconnect. If it still fails, use a phone hotspot. |
| **VPN-412** | Device certificate expired or missing. | Self Service → **Renew device certificate**, restart the laptop, connect again. Needs to be done on a Fernhill network or with internet access to Self Service. |
| **VPN-691** | Authentication failed: wrong password, expired password, or the MFA push was denied or timed out (60 seconds). | Check your password at the sign-in portal; if locked, follow RB-IT-202. Retry and approve the push within 60 seconds. |
| **VPN-720** | Connected but no IP address assigned; the address pool for that gateway is full. | Wait 5 minutes and reconnect, or choose another gateway. If it persists for more than 30 minutes, raise a P2 ticket. |
| **VPN-1105** | Your FernGate client is older than the minimum supported version (5.0). | Update from Self Service. |
| **VPN-2040** | Device failed the health check (encryption off, endpoint protection not running, or OS updates more than 30 days behind). | Install pending updates and restart. If the error persists, contact the Service Desk — do not disable endpoint protection. |

## Other problems

- **Connected but internal sites won't load:** disconnect, flush DNS (restart works), reconnect. Check that you are not on a guest network that intercepts DNS.
- **Slow connection abroad:** switch to `vpn-eu` or `vpn-us`, whichever is nearer. Working abroad requires an approved RW-2 request (POL-HR-030).
- **Video calls drop on VPN:** you don't need VPN for video calls; disconnect during the call.

## Escalation

If none of the above helps, contact the IT Service Desk:

- Service Portal: **it.fernhill.example** (category *Network → VPN*)
- Phone: extension **4357** or +1 541 555 0199 (24 hours)
- Include the error code, gateway, your location, and the time of the failure.

Never share your password or approve an MFA prompt you did not start. Unexpected prompts are a security incident — see RB-IT-204.
