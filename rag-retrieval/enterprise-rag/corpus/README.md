# Fernhill Outfitters document collection

This folder holds the documents for the enterprise RAG example: the internal and public files of one company, Fernhill Outfitters, Inc. The app parses, chunks, embeds and indexes these files. It then compares exact vector search, HNSW, keyword full-text search and hybrid search, applies permission filters, and runs a semantic cache.

**Fernhill Outfitters is a fictional company created for teaching.** Every document, person, product, number, address and phone number here is original and invented for this example. Domains use the reserved `.example` suffix and phone numbers use the 555 range. Any resemblance to a real company or person is unintended.

## About the company

Fernhill designs, makes and sells outdoor gear: tents, packs, apparel and footwear. It has about 1,400 employees (1,402 at December 31, 2025, and 1,438 at September 30, 2026). Its sites are a headquarters and repair workshop in Alder Bay, Oregon, a distribution centre in Reno, a design studio in Toronto, a London office and 24 stores. The fiscal year is the calendar year. Figures agree across documents. For example, the handbook headcount matches the FY2025 annual report, the quarterly press releases add up to the trend in the annual reports, and the office directory adds up to the Q3 FY2026 headcount.

## Layout

| Path | Contents |
| --- | --- |
| `source/` | 45 source documents |
| `manifest.json` | One entry per file in `source/`, with id, title, type, format, department, access groups, effective date, version, supersedes, policy number and summary. The manifest is authoritative. |
| `updates/` | Two later revisions for the "document updated" demo, and `updates.json` in manifest format |
| `golden.json` | 80 evaluation questions with role, category, relevant documents, a reference answer and a note |

### Formats

- **`format: pdf` or `docx`**: Markdown with YAML front matter. The app renders these to PDF or DOCX before parsing, so the parsers see real headings, numbered clauses and tables.
- **`format: md`**: Markdown that stays Markdown (runbooks, FAQs, announcements, the sales playbook).
- **`format: html`**: simple HTML pages (press releases, customer pages, product pages). `<meta name="fernhill:...">` tags repeat some metadata, but the manifest takes precedence.
- **`format: csv`**: spreadsheets with a header row.

### Access groups

`access` lists the groups allowed to read a document: `public` (everyone, including guests), `employee` (any employee), `hr`, `finance`, `leadership` and `sales`. The app handles inheritance (for example, a leadership member is also an employee). The golden set's `role` field is the asking user's role, with `guest` meaning public documents only.

## Documents

| id | Title | Type | Format | Access |
| --- | --- | --- | --- | --- |
| `pol-hr-pto-2025` | Paid Time Off Policy (2025), POL-HR-014 v1, superseded | policy | docx | employee |
| `pol-hr-pto-2026` | Paid Time Off Policy (2026), POL-HR-014 v2 | policy | docx | employee |
| `pol-hr-parental-leave` | Parental Leave Policy, POL-HR-021 | policy | pdf | employee |
| `pol-hr-remote-hybrid` | Remote and Hybrid Work Policy, POL-HR-030 | policy | docx | employee |
| `pol-hr-performance-reviews` | Performance Review Policy, POL-HR-040 | policy | docx | employee |
| `pol-lg-code-of-conduct` | Code of Business Conduct and Ethics, POL-LG-001 | policy | pdf | employee |
| `pol-lg-anti-bribery-gifts` | Anti-Bribery and Gifts Policy, POL-LG-004 | policy | pdf | employee |
| `pol-lg-whistleblower` | Whistleblower and Speak Up Policy, POL-LG-007 | policy | docx | employee |
| `pol-fn-travel-expense` | Travel and Expense Policy, POL-FN-102 v3 | policy | pdf | employee |
| `pol-fn-procurement` | Procurement Policy, POL-FN-110 | policy | docx | employee |
| `pol-fn-corporate-card` | Corporate Card Policy, POL-FN-120 | policy | docx | employee |
| `pol-it-information-security` | Information Security Policy, POL-IT-001 | policy | pdf | employee |
| `pol-it-data-classification-retention` | Data Classification and Retention Policy, POL-IT-005 | policy | pdf | employee |
| `pol-it-acceptable-use` | Acceptable Use Policy, POL-IT-010 | policy | docx | employee |
| `rb-it-vpn-setup` | RB-IT-201 FernGate VPN Setup and Troubleshooting | runbook | md | employee |
| `rb-it-password-mfa` | RB-IT-202 Password Reset and MFA | runbook | md | employee |
| `rb-it-laptop-request` | RB-IT-203 Laptop and Hardware Requests | runbook | md | employee |
| `rb-it-security-incident-reporting` | RB-IT-204 Security Incident Reporting | runbook | md | employee |
| `faq-it` | IT Help FAQ | faq | md | employee |
| `faq-hr` | HR FAQ | faq | md | employee |
| `handbook-employee-2026` | Employee Handbook 2026 | handbook | pdf | employee |
| `ar-fy2024` | Annual Report FY2024 | annual-report | pdf | public |
| `ar-fy2025` | Annual Report FY2025 | annual-report | pdf | public |
| `pr-q1-fy2026` | Q1 FY2026 results press release | press-release | html | public |
| `pr-q2-fy2026` | Q2 FY2026 results press release | press-release | html | public |
| `pr-q3-fy2026` | Q3 FY2026 results press release (as first issued) | press-release | html | public |
| `cust-warranty` | The Fernhill Warranty | customer-page | html | public |
| `cust-returns-repairs` | Returns and Repairs | customer-page | html | public |
| `spec-fh-tr-220` | Trailhead 2 Ultralight Tent (FH-TR-220) | product-spec | html | public |
| `spec-fh-bc-340` | Basecamp 4 Family Tent (FH-BC-340) | product-spec | html | public |
| `spec-fh-pk-655` | Switchback 55 Backpack (FH-PK-655) | product-spec | html | public |
| `spec-fh-fw-118` | Ridgeline Mid Waterproof Hiking Boot (FH-FW-118) | product-spec | html | public |
| `sheet-holidays-2026` | 2026 Holiday Calendar by Office | spreadsheet | csv | employee |
| `sheet-office-locations` | Office Locations Directory | spreadsheet | csv | employee |
| `sheet-benefits-2026` | 2026 Benefits Plan Comparison | spreadsheet | csv | employee |
| `sheet-salary-bands-2026` | 2026 Salary Bands by Level | spreadsheet | csv | hr |
| `sheet-dept-budget-fy2026` | FY2026 Department Budget | spreadsheet | csv | finance |
| `min-board-2026-q2` | Board minutes, May 14, 2026 | minutes | pdf | leadership |
| `min-board-2026-q3` | Board minutes, August 20, 2026 | minutes | pdf | leadership |
| `prc-hr-workplace-investigations` | Workplace Investigation Procedure, PRC-HR-050 | procedure | pdf | hr |
| `playbook-sales-wholesale` | Wholesale Sales Playbook 2026 | playbook | md | sales |
| `ann-pto-2026-change` | Announcement: More time off in 2026 | announcement | md | employee |
| `ann-london-office-move` | Announcement: London office move | announcement | md | employee |
| `ctr-msa-kettlewood` | Master Services Agreement with Kettlewood Freight & Fulfilment B.V. (excerpt) | contract | docx | employee |
| `ctr-nda-template` | Mutual NDA template LGL-NDA-02 | contract | docx | employee |

### Updates (`updates/`)

| id | Supersedes | Change |
| --- | --- | --- |
| `pol-fn-travel-expense-v4` | `pol-fn-travel-expense` | Version 4, effective November 1, 2026. The London meals per diem rises from £75 to £82 and the London lodging cap from £240 to £265. Vice President approval now starts above US$5,000 instead of US$7,500, and a new Chief Financial Officer level applies above US$15,000. |
| `pr-q3-fy2026-corrected` | `pr-q3-fy2026` | Corrected release of November 5, 2026. Q3 operating income is restated from $19.4 million (9.8%) to $18.7 million (9.4%), and operating expenses and other expense are reclassified to match. Revenue, gross margin, net income and EPS are unchanged. |

## Teaching traps

Each trap is deliberate. The question ids refer to `golden.json`.

| Trap | Where it lives | Golden questions |
| --- | --- | --- |
| **Superseded versions.** PTO v1 and v2 share most of their wording but differ in every number: tiers at 3/7 years become 5/10 years, 15/18/22 days become 18/22/26, carryover goes from 5 to 10 days, and the blackout dates change. The current answer must come from v2. | `pol-hr-pto-2025` vs `pol-hr-pto-2026` (also `ann-pto-2026-change`) | q23, q24, q25, q26 |
| **Stale facts in newer documents.** The London address and the Reno headcount both appear in two versions, and the newer one must win. | `sheet-office-locations`, `ann-london-office-move`, `ar-fy2025`; within restricted minutes, Project Larch is about 62 roles in Q2 and 58 in Q3 | q27, q28, q35 |
| **Document updates.** After `updates/` is ingested, the answers must change and cached answers must be invalidated. | `pol-fn-travel-expense-v4`, `pr-q3-fy2026-corrected` | q29, q30, q53 |
| **Exact identifiers** that keyword search finds better than vector search: error codes, expense codes, SKUs, policy numbers and form names. | `rb-it-vpn-setup` (VPN-809, VPN-412, VPN-691, VPN-720, VPN-1105, VPN-2040), `pol-fn-travel-expense` (T-110 to T-130), product pages (FH-TR-220, FH-BC-340, FH-PK-655, FH-FW-118), policy numbers POL-xx-nnn, forms RW-2, GH-1, PR-7, PR-9, IT-REQ-04, COI-1, CC-1, EX-5, HR-PL-3 | q01–q08 |
| **Vocabulary mismatch** that vector search handles better than keyword search ("baby arrives" means parental leave, "work from Lisbon" means working abroad, "clean up a river" means Stewardship Days). | HR, legal, IT and retention policies | q09–q16 |
| **Facts that live only in tables or CSV cells**: segment and regional revenue, per diem by city, plan deductibles, holidays and approval bands. | annual reports, `pol-fn-travel-expense`, `sheet-*.csv`, `pol-fn-procurement` | q17–q22, plus most cache pairs |
| **Restricted facts.** The same question is asked by a role that may see the answer and by one that may not. HR cannot see the leadership-only restructuring, and guests cannot see employee policies. | `sheet-salary-bands-2026` (hr), `sheet-dept-budget-fy2026` (finance), `min-board-2026-q2/q3` (leadership: Project Kestrel, Project Larch), `playbook-sales-wholesale` (sales), `prc-hr-workplace-investigations` (hr) | q31–q43 |
| **Cross-document questions** that need two or more documents. | warranty plus repair prices, gifts policy plus expense codes, VPN runbook plus password runbook, annual report plus press releases, contract plus procurement policy | q44–q48 |
| **Semantic-cache false hits.** Near-duplicate questions have different answers, so a loose similarity threshold returns the wrong cached answer. | FY2024 vs FY2025 revenue, PTO under 5 vs 5–10 years, London vs Paris per diem, tent vs footwear warranty, Q2 vs Q3 gross margin, PPO 500 vs HDHP premium, Standard vs Executive card, FY2024 vs FY2025 headcount | q49–q64 (8 pairs) |
| **Safe cache hits.** Paraphrases with the same answer. | password reset, phishing report, return window, parental leave, gift limit, laptop request, payday, 401(k) match | q65–q80 (8 pairs) |
| **Permission-aware caching.** The same question text with a different role must not share a cache entry. | permission pairs | q31/q32, q33/q34, q35/q36, q37/q38, q39/q40, q41/q42 |

Some secondary traps are not scored in the golden set:

- The FY2024 and FY2025 annual reports both include segment, regional, quarterly and five-year tables with overlapping years, so a chunk can contain the right number in the wrong column.
- The Speak Up investigation target (60 days, POL-LG-007) differs from the HR investigation report deadline (30 days, PRC-HR-050).
- The public FY2026 capex outlook (about $32 million) matches the total of the restricted budget's capex column, but the restricted per-department figures are not public.

## Golden set fields

`id`, `question`, `role` (`guest`, `employee`, `hr`, `finance`, `leadership`, `sales`), `category` (`keyword`, `paraphrase`, `table`, `freshness`, `permission`, `cross-doc`, `cache-false-hit`, `cache-safe-hit`), `relevantDocs` (ids from `manifest.json` or `updates/updates.json`; empty when the user may not see the answer), `answer` (a short reference answer with the exact figure), optional `pairWith`, and `note`. For the update questions (q29, q30, q53), the answer gives both the value before and the value after `updates/` is ingested.

## Provenance

All content is original and fictional, written for this example. No real company documents, people, products or trademarks were used. Holiday dates follow the 2026 public-holiday calendars of the United States, Ontario and England.
