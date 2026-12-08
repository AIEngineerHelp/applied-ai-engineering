---
id: pol-it-information-security
title: Information Security Policy
type: policy
format: pdf
department: Security
access: [employee]
policyNumber: POL-IT-001
version: 5
effectiveDate: 2026-02-01
owner: Tomas Reyes-Lindqvist, Chief Information Security Officer
---

# Information Security Policy

**Policy number:** POL-IT-001
**Version:** 5
**Effective date:** February 1, 2026
**Policy owner:** Tomas Reyes-Lindqvist, Chief Information Security Officer
**Approved by:** Audit Committee of the Board of Directors, January 21, 2026
**Review cycle:** Annual

## 1. Purpose

This policy establishes how Fernhill Outfitters protects the confidentiality, integrity and availability of its information and systems, including customer payment and order data, employee records, and unreleased product designs. It is the top-level security policy; detailed standards and runbooks are issued under it.

## 2. Scope

This policy applies to all employees, contractors, and third parties with access to Fernhill information or systems, and to all company-owned or managed devices, cloud services, networks, point-of-sale systems in stores, and warehouse systems at the Reno Distribution Centre.

## 3. Roles and responsibilities

3.1 The **Chief Information Security Officer (CISO)** owns this policy, runs the Security team, and reports quarterly to the Audit Committee.

3.2 The **Head of IT**, Samir Kowalczyk, is responsible for operating systems in line with this policy.

3.3 **System owners** are accountable for access approvals and data classification for their systems.

3.4 **Every user** protects their credentials, follows this policy, and reports security incidents promptly.

## 4. Information classification

All information is classified as Public, Internal, Confidential or Restricted and handled according to POL-IT-005 (Data Classification and Retention Policy).

## 5. Identity and access management

5.1 Access is granted on the principle of least privilege and must be requested through the IT Service Portal with system-owner approval.

5.2 **Multi-factor authentication (MFA)** is required for all remote access, email, cloud applications, administrator accounts, and any system containing Confidential or Restricted data. Approved MFA methods are the Fernhill Verify app with number matching and hardware security keys. SMS codes are not permitted, except as a temporary method for up to 7 days while a replacement device is being set up.

5.3 Passwords must be at least **14 characters**. Passwords are not changed on a fixed schedule; they must be changed immediately if compromise is suspected. Accounts lock for 30 minutes after **10 failed sign-in attempts**.

5.4 Privileged access is granted just-in-time for no more than 8 hours and is logged.

5.5 System owners review user access **quarterly** for systems holding Confidential or Restricted data and annually for all others.

5.6 Access is removed by the end of the employee's last working day, or within 1 hour for involuntary terminations.

## 6. Devices and endpoints

6.1 Only company-managed devices may access Confidential or Restricted data. Personal phones may access email and chat only after enrolling in mobile device management.

6.2 Laptops must have full-disk encryption, endpoint detection and response, automatic screen lock after 10 minutes, and supported operating system versions.

6.3 USB mass-storage devices are blocked by default on company laptops. Exceptions require Security approval.

## 7. Vulnerability and patch management

| Severity | Patch or mitigation deadline |
| --- | --- |
| Critical (actively exploited, or CVSS 9.0 or higher on internet-facing systems) | 7 calendar days (72 hours if actively exploited) |
| High | 30 calendar days |
| Medium | 90 calendar days |
| Low | Next scheduled maintenance |

Exceptions require a documented risk acceptance signed by the CISO.

## 8. Network security

8.1 Remote access to internal systems uses the **FernGate VPN** or the zero-trust application gateway. Split tunnelling is disabled for Restricted systems.

8.2 Store point-of-sale networks are segmented from corporate networks and comply with payment card industry requirements.

8.3 Guest Wi-Fi is isolated from all internal networks.

## 9. Logging and monitoring

Security logs from identity, endpoint, network and cloud systems are sent to the central security monitoring platform and retained for **1 year** (see POL-IT-005). The Security Operations function monitors alerts 24 hours a day through a managed detection partner.

## 10. Third-party security

10.1 Suppliers that will process Confidential or Restricted data, or connect to Fernhill systems, must complete a **vendor security review** before contract signature (see POL-FN-110).

10.2 Contracts must include security, breach-notification (no later than 72 hours) and audit clauses.

## 11. Incident management

11.1 Users must report suspected security incidents — including phishing, lost devices, malware, or data sent to the wrong recipient — **within 1 hour** of discovery, using the steps in the Security Incident Reporting runbook (RB-IT-204).

11.2 Incidents are classified SEV-1 to SEV-4. SEV-1 incidents trigger the Incident Response Plan, including notification to the CEO and General Counsel within 2 hours.

11.3 Personal data breaches are assessed by Legal for regulatory notification. Where the UK GDPR applies, the regulator is notified within 72 hours of Fernhill becoming aware of a reportable breach.

## 12. Business continuity

Critical systems (e-commerce, order management, warehouse management, payroll) have documented recovery plans, tested at least annually, with a recovery time objective of 8 hours and a recovery point objective of 1 hour.

## 13. Security awareness

All users complete security awareness training on joining and annually. Monthly phishing simulations are run; users who fail two simulations in a quarter receive additional training.

## 14. Compliance

Breaches of this policy may result in disciplinary action, up to and including termination, and loss of system access.

## Related documents

- POL-IT-005 Data Classification and Retention Policy
- POL-IT-010 Acceptable Use Policy
- RB-IT-201 VPN Setup and Troubleshooting
- RB-IT-202 Password Reset and MFA
- RB-IT-204 Security Incident Reporting
