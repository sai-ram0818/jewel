# IGII Lab Certificate System: Backend Build Spec

> **What this is:** a backend spec reverse-engineered from two screen recordings of the working system ("CertFyr Pro", running for lab **IGI2V**, International Gemmexperts Institute India, at `igii.org.in`).
> **How to use it:** paste the whole file into Claude Code and ask it to build or finish the backend so it behaves the same way. Visual design is out of scope. Pages are described only by the data they need and the actions they trigger.
>
> **Confidence markers used below**
> - **[SEEN]**: shown working in the videos. Build it exactly as described.
> - **[INFERRED]**: strongly implied by the UI (a field, label, or button), but the behaviour wasn't shown. Build the sensible version.
> - **[NOT SHOWN]**: only a menu item was visible. A minimal suggested design is given. Confirm with the owner before polishing it.

---

## 0. Instructions for Claude Code

1. Read the existing codebase first. Keep the stack, ORM, auth, and folder layout that are already there. If nothing exists yet, use **Node.js + TypeScript, Express (or Fastify), PostgreSQL, and Prisma**. Render PDFs with a headless browser (Playwright/Puppeteer) or `pdfkit`.
2. Build in this order: **Auth/tenant, Customers, Reception documents, Certificates (auto-created from document lines), Finish flow + Description Builder, Public certificate page + PDF, Search/filters, Dashboard stats**, and after that the [NOT SHOWN] modules.
3. Every rule in §5 (ID formats) and §8 (Description Builder) must have unit tests. Use the examples in §12 as test fixtures.
4. All business data is scoped by `lab_id` (multi-tenant; see §2).
5. Dates are shown as `DD-MM-YYYY` and times as `HH:mm` (24h) in lists. Timezone is `Asia/Kolkata`. Store everything in UTC.

---

## 1. The business flow in one paragraph

A jeweller (customer) walks in with jewellery or stones. Front-desk staff open **Reception**, find or create the customer by phone, and create a **Document** (an intake receipt) with one **line per item**. **Every line that has a description automatically creates a draft Certificate** with a running certificate number. A grader then opens each draft certificate's **Finish** page. They attach a photo, use the **Description Builder → Magic Wand** to generate the formal description, fill in shape/cut, carat weight, colour, clarity and comments, and press **Finish Certificate**. The certificate becomes **Finished**, gets a public page at `/cert/{certNo}` with an embedded PDF ("E-COPY"), and can be downloaded, printed, or shared on WhatsApp. When the customer collects everything, staff **Close** the document, which moves it to "inactive documents".

```
Customer ──< Document (receipt) ──< DocumentLine ──1:1── Certificate ──< Photo
                                                         status: not_finished → finished
```

---

## 2. Tenancy, users, auth

### 2.1 Lab (tenant) [SEEN/INFERRED]
The header reads: *"Signed in as SUNNY · CertFyr Pro · Lab code IGI2V"*. The dashboard shows *"Package used 0%"*.

| field | type | notes |
|---|---|---|
| id | pk | |
| name | text | "International Gemmexperts Institute India" |
| short_name | text | "IGII" (sidebar brand) |
| lab_code | text, unique | "IGI2V". Used as a prefix in customer codes and long certificate codes |
| cert_prefix | text | "80J". Prefix of the public certificate number (§5.1) |
| plan_name | text | "CertFyr Pro" |
| plan_cert_quota | int, nullable | certificates allowed per package period. Drives "Package used %" [INFERRED] |
| plan_period_start / end | date | [INFERRED] |
| logo_url, address, phone, terms_url | text | used on the PDF and the "Terms" link |
| whatsapp_template | text | message body for "Send on WhatsApp" [INFERRED] |

### 2.2 User [SEEN]
The sidebar footer shows **SUNNY / Admin**, a **Log out** button, and **Terms**.

| field | notes |
|---|---|
| id, lab_id, username, display_name, password_hash | |
| role | `admin` \| `staff` \| `grader` [INFERRED; only Admin seen] |
| is_active | |

- Session or JWT auth. All `/api/*` routes need auth **except** the public certificate and verify endpoints (§9).
- Admin-only actions: delete certificate, delete customer, Administration, Billing. [INFERRED]

---

## 3. Data model

### 3.1 Customer [SEEN]
The list is at `/dumpusers`. It has 38 customers, and "36 customers" was shown before one was added in the video.

| field | type | notes |
|---|---|---|
| id | serial int | shown as **Customer ID** (38, 37, 36 …) |
| lab_id | fk | |
| code | text, unique per lab | `"{lab_code}{id}USR"`, e.g. `IGI2V38USR`. Generated after insert |
| phone | text | primary lookup key. **Validate** (see note) |
| name | text | "Name / organisation", e.g. "SR JEWELS", "sairam" |
| contact_person | text | from the New Customer modal |
| address | text | edit page |
| gst | text | edit page (Indian GSTIN) |
| branch | int, default 0 | list column "Branch" (all 0) [INFERRED: multi-branch later] |
| default_report_format | text, nullable | null means **"Latest one used (automatic)"**. Help text: *"New certificates of this customer start with this format."* |
| last_report_format_used | text, nullable | updated whenever one of their certificates is finished. Used when the default is automatic |
| membership_until | date, nullable | "Membership: Not a member!" plus a "Duration (in years) [Add]" input |
| created_at, updated_at, deleted_at | | soft delete |

> **Data-quality note (seen in prod data):** some customers have `.env.staging`, `.env.local`, or an email address stored as the phone, and `NIL` as the name. The old system did no validation. New code must:
> - normalise the phone: strip spaces and `+91`, and require 10 digits starting 6 to 9 (allow an override flag for foreign numbers)
> - reject duplicate phones within a lab (409, return the existing customer)
> - require a non-empty name

### 3.2 Document (reception intake receipt) [SEEN]
The list is at `/receipts`.

| field | type | notes |
|---|---|---|
| id | pk | |
| lab_id | fk | |
| number | int, unique per lab | sequential, e.g. 1000108 … **1000115**. Start at `1000001` for a new lab |
| customer_id | fk | |
| customer_name_snapshot | text | the form lets staff override the name per document |
| phone_snapshot | text | |
| contact_person | text | |
| submitted_by | text | free text: who physically handed over the goods (e.g. "trial") |
| reception_detail | text | free text, e.g. "Reception" |
| item_type | text | e.g. "Jewellery", "Natural Diamond" (free text with suggestions) |
| comments | text | "Grading request / comments" |
| received_at | timestamptz | set on create. Shown as "Received 03-12-2026, 04:19 PM" |
| delivery_date | date | **defaults to today** in the form |
| status | enum `active` \| `closed` | |
| closed_at, closed_by | | |
| created_by | fk user | |

Derived: `items` = count of lines (the list shows it).

### 3.3 DocumentLine [SEEN]
| field | type | notes |
|---|---|---|
| id | pk | |
| document_id | fk | |
| serial | int | 1, 2, 3 … shown as `01`, `02` |
| report_type | enum | `JD` = jewellery (default), `GS` = gemstone, `LD` = loose diamond, `RD` = rudraksh [INFERRED from the "Rudraksh" filter chip] |
| description | text | item name from the combo list (§7.3), e.g. "Necklace" |
| weight_g | decimal(10,3) | gross weight in grams |
| ct_wt | decimal(10,3) | carat weight of stones |
| pcs | int | number of stones |
| metal | text | e.g. "Yellow Gold" |
| style | text | style number, optional |
| certificate_id | fk, nullable | set when the certificate is auto-created |

**Rule [SEEN]:** *"A certificate is started for every line with a description."* Lines with an empty description are dropped on save. Lines whose description is non-empty create a Certificate in the same transaction.

### 3.4 Certificate [SEEN]
| field | type | notes |
|---|---|---|
| id | pk | |
| lab_id | fk | |
| serial_no | int, unique per lab | running counter 1, 2, … **325, 326**. Shown as **No.** and as **"Short code: 325"** |
| cert_no | text, unique | public number, e.g. `80J003262612` (§5.1) |
| long_code | text, unique | e.g. `IGI2V202612038022326ART` (§5.2). Printed small beside cert_no |
| alpax_code | char(5), unique | e.g. `FAJQF`, `DI97M`, `DD3GD` (§5.3). Optional list column "Alpax Code" |
| customer_id | fk | |
| document_id, document_line_id | fk, nullable | null if created directly via "+ New certificate" |
| report_type | enum | copied from the line |
| status | enum `not_finished` \| `finished` | |
| description | text | the final formal sentence |
| shape_cut | text | e.g. "(2) Round Brilliant" |
| total_est_weight | text | carat value, e.g. "5.7". Stored as given. Rendered with " Carats" appended if it is purely numeric (§6.4) |
| color | text | e.g. "E - F" |
| clarity | text | e.g. "VVS" |
| comments | text | |
| report_format | text | e.g. **"CC"** (see §7.5) |
| weight_g | decimal | copied from the line. Shown in list column **Weight** |
| receipt_notes | jsonb | snapshot of the line, rendered as "Notes from Receipt" (§6.1) |
| builder_state | jsonb | last Description Builder inputs (§8), so the builder reopens pre-filled |
| primary_photo_id | fk, nullable | |
| finished_at, finished_by | | the list **Date** column = `finished_at`, falling back to `created_at` |
| created_at, updated_at, deleted_at | | soft delete |

### 3.5 Photo [SEEN]
| field | notes |
|---|---|
| id, lab_id, certificate_id (nullable while still in the inbox) | |
| storage_key, mime, width, height, bytes | |
| source | `upload` \| `inbox` \| `scan` |
| variant_of | fk to the original. Crop/Edit and Enhance create a new variant and keep the original |
| created_by, created_at | |

"Upload photos" (sidebar) puts photos into an **inbox** (`certificate_id = null`). The Finish page's **From Inbox** attaches one of them. [INFERRED]

### 3.6 Supporting tables
- `counters(lab_id, name, value)` holds `document_number`, `certificate_serial`. Increment inside a transaction with `SELECT … FOR UPDATE` (or a Postgres sequence per lab) so two front-desk users never get the same number.
- `comment_templates(lab_id, text, sort_order, report_type nullable)` holds the six quick-fill comments (§7.4).
- `lookup_values(lab_id, kind, value, sort_order)` with kinds `item_description`, `metal`, `polish`, `stone`, `color`, `clarity`, `shape_cut`, `item_type`, `report_format`.
- `audit_log(lab_id, user_id, entity, entity_id, action, diff jsonb, at)`. Write an entry on create/update/finish/delete/close.

---

## 4. Certificate state machine [SEEN]

```
            (document saved with line description)
                         │
                         ▼
                 ┌───────────────┐   Finish Certificate (validation passes)  ┌──────────┐
   + New cert ──►│ not_finished  │ ────────────────────────────────────────► │ finished │
                 └───────────────┘ ◄──────────────────────────────────────── └──────────┘
                                     "Edit again" / edit (stays finished; re-saving
                                      updates fields and re-renders the PDF)
```
- A finished certificate can be edited. Editing keeps `finished` status, updates `updated_at`, writes an audit entry, and invalidates the cached PDF.
- Delete is a soft delete, admin only. Deleted certificates disappear from lists and public pages (the public page returns 404 / "not found").
- Finishing updates the customer's `last_report_format_used`.

---

## 5. Identifier formats (must match exactly)

Worked examples from the videos:

| No. | cert_no | long_code | finished |
|---|---|---|---|
| 323 | 80J003232611 | IGI2V202611135215323ART | 13-11-2026 |
| 324 | 80J003242611 | IGI2V202611265457324ART | 26-11-2026 |
| 325 | 80J003252611 | IGI2V202611308410325ART | 30-11-2026 |
| 326 | 80J003262612 | IGI2V202612038022326ART | created 03-12-2026 |

### 5.1 `cert_no`
```
cert_no = {cert_prefix}{serial_no padded to 5}{YY}{MM}
          "80J"       + "00326"               + "26" + "12"   → 80J003262612
```
YY/MM are the year and month the certificate was **created**. 326 was created in Dec 2026 and 325 in Nov 2026.

### 5.2 `long_code`
```
long_code = {lab_code}{YYYYMMDD}{4 random digits}{serial_no padded to 3, or more digits if it grows}{suffix}
            "IGI2V" + "20261203" + "8022" + "326" + "ART"
```
- The date is the creation date.
- The 4 random digits are 0000–9999 and make the code unguessable.
- The suffix was `ART` for every jewellery (JD) certificate shown. The Finish page heading also reads **"Finish ART"**. Use a per-report-type suffix map that defaults to `ART`: `{JD: "ART", GS: "ART", LD: "ART", RD: "ART"}`, configurable per lab [INFERRED: only JD seen].

### 5.3 `alpax_code`
5 characters, uppercase A–Z plus 0–9, random and unique per lab (e.g. `FAJQF`). Use it as a short verification code (it can be typed into Verify). [INFERRED purpose]

### 5.4 Document number
Sequential per lab, starting at 1000001. Seen: 1000114 → the next one created was **1000115**.

### 5.5 Customer code
`{lab_code}{customer.id}USR`, e.g. `IGI2V38USR`.

---

## 6. Screens → backend behaviour

### 6.1 Dashboard [SEEN]
Needs one endpoint, `GET /api/dashboard`, returning:

| widget | definition |
|---|---|
| Certificates today | count certificates with `finished_at` in today (IST) |
| This week | … finished this ISO week (Mon–Sun, IST) |
| This month | … this calendar month |
| This year | … this calendar year (seen: 140) |
| All certificates | count of all non-deleted certificates (seen: 325) |
| Customers | count of non-deleted customers (seen: 35 → later 38) |
| Documents today | documents with `received_at` today |
| Package used % | `round(certs_in_current_plan_period / plan_cert_quota * 100)`. 0% if no quota |
| Last 14 days | array of `{date, count}` for the 14 days ending today. Counts by `finished_at`. Header shows the total ("2 certificates") |
| Latest certificates | the 8 most recent by `finished_at desc`: cert_no, long_code, customer name, description (truncated client-side), status, date-time |

**Certificate management** box: "View Certificate [Cert ID] Submit" and "Edit Certificate [Cert ID] Submit".
`GET /api/certificates/resolve?q=` accepts a cert_no, long_code, serial_no (short code), or alpax_code and returns `{id, cert_no}`. The UI then goes to `/cert/{cert_no}` (view) or the Finish page (edit). 404 if not found.

Top quick buttons: New Certificate, All Certificates, Reception, Customers, Reports. These are navigation only.

### 6.2 Certificates list `/all` [SEEN]
Tabs: **All certificates** | **Verify**. Header: "Certificates · 325 found" and **+ New Certificate**.

`GET /api/certificates` query params:

| param | behaviour |
|---|---|
| `status` | `all` (default) \| `finished` \| `not_finished` (chips: All, Finished, Not finished) |
| `type` | `GS` (Gem), `LD` (Diamond), `JD` (Jewellery), `RD` (Rudraksh). Chips toggle; allow multiple |
| `q` | free text. Case-insensitive match on cert_no, long_code, alpax_code, customer name, customer phone, description, color, comments. Placeholder: *"Search id, customer, phone, description, colour, comments"*. Use Postgres `ILIKE` or a `tsvector` + trigram index |
| `numbers` | filter on **serial_no** using a mini-language. Placeholder: *"Numbers e.g. 12,20-30,>5"*. Grammar: comma-separated terms; each term is `N`, `A-B` (inclusive), `>N`, `<N`, `>=N`, `<=N`. Terms are OR-ed together. Reject invalid input with 400 and a message |
| `customer` | name or phone (partial match) |
| `issued_from`, `issued_from_time`, `issued_to`, `issued_to_time` | inputs are `DD/MM/YYYY` and `HH:MM AM/PM`. Combine into IST datetimes and filter on the effective date (finished_at, or created_at). A missing time means 00:00 for "from" and 23:59:59 for "to" |
| "More filters" [INFERRED] | `report_format`, `color`, `clarity`, `created_by`, `document_number` |
| `sort` | default `serial_no desc` |
| `page`, `page_size` | default 50. Return `total` for "N found" |
| `columns` | client-side only ("Columns" button toggles columns such as Alpax Code). The API always returns all fields |

Each row returns: serial_no, cert_no, long_code, alpax_code, customer {id, name}, description, weight_g, report_format, status, date.
Row checkboxes allow bulk actions. Provide `POST /api/certificates/bulk` with `{ids, action: "print"|"download_zip"|"delete"}` [INFERRED].

**Verify tab:** `GET /api/public/verify?code=` (public). It accepts a cert_no, long_code, or alpax_code and returns the public summary (§9) or "not found".

### 6.3 Customers `/dumpusers` [SEEN]
- `GET /api/customers?q=` searches name, phone, or code. Columns: Customer ID, Code, Phone, Name, Branch. Sorted by id desc. Header "38 customers".
- `POST /api/customers` (Add customer / New Customer modal): `{phone, name, contact_person}`. On success the UI shows a "Customer Created." banner. If the phone already exists, return 409 with the existing record.
- `GET /api/customers/:id` returns the edit page data, including membership status.
- `PATCH /api/customers/:id`: `{name, phone, address, gst, default_report_format|null}`.
- `POST /api/customers/:id/membership`: `{years}`. Sets `membership_until = max(today, current membership_until) + years`. The UI shows "Member until DD-MM-YYYY" or "Not a member!".
- "View certificates" goes to the certificates list with `customer=<id>`.
- `DELETE /api/customers/:id` (admin) soft-deletes. Block it with 409 if the customer has active documents. Their certificates remain.

### 6.4 Reception `/receipts` [SEEN]
List: **Document | Customer | Items | Delivery | [View] [Edit] [Close]**. Search box: *"Find by number, name or phone"*. Buttons: New Document, New Customer, View inactive documents, Refresh.

- `GET /api/documents?status=active&q=` (default active, newest first). `status=closed` backs "View inactive documents".
- `POST /api/documents` creates the document plus its lines plus their certificates in **one transaction** (§6.5). Response `{id, number}`. The UI shows **"CREATED DOCUMENT #1000115"**.
- `GET /api/documents/:id` returns the View modal data: customer, phone, contact person, submitted by, received (date-time), reception detail, delivery, item type, comments, and lines with their linked `cert_no` (clickable, opens the Finish page).
- `PATCH /api/documents/:id` (Edit) can change header fields and add, edit, or remove lines:
  - a **new** line with a description creates a new certificate
  - editing a line updates that certificate's `receipt_notes`, and also its weight if the certificate is still `not_finished`
  - removing a line whose certificate is `not_finished` soft-deletes the certificate. If the certificate is `finished`, return 409 ("certificate already finished. Delete the certificate first")
- `POST /api/documents/:id/close` sets status=closed and closed_at. `POST /api/documents/:id/reopen` reverses it [INFERRED].
- View modal footer buttons:
  - **Document**: `GET /api/documents/:id/receipt.pdf`. A customer receipt (lab header, document no, customer, received/delivery dates, line table, terms) [INFERRED layout].
  - **Job sheet**: `GET /api/documents/:id/jobsheet.pdf`. An internal sheet: one block per line with cert_no, serial (short code), report type, description, weight, ct wt, pcs, metal, style, and blank boxes for color/clarity notes. Add a barcode/QR of cert_no if possible [INFERRED].
  - **Print certificates**: `GET /api/documents/:id/certificates.pdf` merges the PDFs of all **finished** certificates on this document.

### 6.5 New Document modal (most important intake flow) [SEEN]

Header fields: **Phone** ("Name or phone" search, with a **+** button), **Customer name**, **Contact person**, **Submitted by**, **Reception detail**, **Item type**, **Grading request / comments**, **Delivery date** (default today).
Line grid: **# | Report | Description | Weight | Ct wt | Pcs | Metal | Style | ×**, plus **Add line**. Report defaults to `JD`.

Behaviour shown:
1. Staff type a phone number (or a name). Call `GET /api/customers/lookup?q=` (phone prefix or name, max 10 results).
2. When a customer is picked, Customer name and Contact person auto-fill, the customer name shows under the phone field, and the **+** turns into an **edit (pencil)** button that opens the customer for editing.
3. If no customer matches, **+** opens New Customer (phone pre-filled) and selects the new customer when saved.
4. **Save stays disabled until a customer is chosen.**

Server-side on `POST /api/documents`:
```
validate: customer_id exists; delivery_date ≥ today − 1 (allow back-dating only for admin); at least one line with a description
BEGIN
  number = next_counter('document_number')
  insert document (received_at = now())
  for each line with non-empty description (serials 01, 02 … in order):
      insert document_line
      serial = next_counter('certificate_serial')
      insert certificate {
          status: not_finished, serial_no: serial,
          cert_no, long_code, alpax_code (§5),
          customer_id, document_id, document_line_id, report_type,
          description: line.description,          // e.g. "Necklace". The grader rewrites it later
          weight_g: line.weight_g,
          report_format: customer.default_report_format ?? customer.last_report_format_used ?? lab default "CC",
          receipt_notes: { report_type, report_number: document.number, report_serial: "01",
                           pcs, ctwt, metal, report: report_type, weight, description, style },
          builder_state: prefill (§8.1)
      }
      link line.certificate_id
COMMIT
```
Proof from the video: document 1000115 with one line `JD | Necklace | 50.42 | 5.7 | 1 | Yellow Gold` immediately had certificate **80J003262612** linked in its View modal, and the Finish page showed "Notes from Receipt: report type JD, report number 1000115, report serial 01, pcs 1, ctwt 5.7, metal Yellow Gold, report JD, weight 50.42, description Necklace".

### 6.6 Finish certificate page ("Finish ART") [SEEN]
Header: "Finish ART", then `cert_no long_code · view`.

`GET /api/certificates/:id/edit` returns:
- certificate fields (description, shape_cut, total_est_weight, color, clarity, comments, report_format)
- primary photo URL, or null (the UI shows "Image missing")
- `receipt_notes` (rendered as "Notes from Receipt")
- `comment_templates` (6 quick-fill strings, §7.4)
- suggestion lists for color, clarity, shape_cut, and report_format (from `lookup_values` plus the most frequently used values in this lab)
- `builder_state` and builder option lists (§8)

Left panel actions:
| button | endpoint | notes |
|---|---|---|
| Replace Image | `POST /api/certificates/:id/photo` (multipart, image/*) | stores the file, sets it primary, returns the URL. UI shows "Photo saved." Max 15 MB. Accept jpg, png, webp, heic (convert heic to jpg). Generate a ~1600px display copy and a ~400px thumbnail |
| From Inbox | `GET /api/photos/inbox`, then `POST /api/certificates/:id/photo/from-inbox {photo_id}` | moves the inbox photo onto the certificate |
| Crop / Edit | `POST /api/photos/:id/crop {x,y,w,h,rotate}` | creates a variant and sets it primary |
| Enhance | `POST /api/photos/:id/enhance` | auto white-balance, contrast, sharpen, and optional background whitening. Creates a variant (use `sharp`) [INFERRED] |

Right panel:
- Fields: Description (textarea), Shape/Cut, Total Estimated Weight, Color (combobox, e.g. "E - F", "E - F - G"), Clarity (combobox, e.g. "VVS"), Comments (textarea) with the "Click one to fill the comments" list (clicking **replaces** the comments text), Report Format.
- **Finish Certificate**: `POST /api/certificates/:id/finish` with all the fields.
  - Validation: description required, at least 10 characters. Report format required. Warn (but don't block) if shape_cut, total_est_weight, color, or clarity is empty. Return `warnings[]`. The client may resend with `force: true`.
  - Effects: status=finished, `finished_at` (set the first time only), finished_by, update the customer's `last_report_format_used`, render and cache the PDF, write an audit entry.
  - Response: `{cert_no, long_code, serial_no}`. The UI shows **"Certificate Finished!"**, "Short code: 326", and the buttons View Certificate (`/cert/{cert_no}`), Download PDF, Print, New Certificate, and Edit again.
- Saving a draft without finishing: `PATCH /api/certificates/:id` with the same body, status unchanged [INFERRED; useful for autosave].

### 6.7 "+ New certificate" (sidebar / dashboard) [INFERRED]
This creates a standalone certificate with no document: `POST /api/certificates {customer_id, report_type, weight_g?, description?}`. It allocates a serial and IDs exactly as in §6.5 and redirects to the Finish page.

---

## 7. Reference lists (seed data)

### 7.1 Report types
| code | label | filter chip |
|---|---|---|
| JD | Jewellery | Jewellery |
| GS | Gemstone | Gem |
| LD | Loose Diamond | Diamond |
| RD | Rudraksh | Rudraksh |

### 7.2 Item types (document header)
"Jewellery", "Natural Diamond", plus free text allowed.

### 7.3 Line description combo list [SEEN, in this order]
Ring, Nosepin, One Pair of Earrings, One Pair of Bangles, Two Pair of Bangles, Bracelet, Pendant, Pendant with Chain, Necklace, Necklace with Pendant, Mangalsutra, Mangalsutra with Chain, Vaddanam, Attachments, Loose Diamond, Natural Rough Diamond, … (the list kept scrolling; make it editable per lab via `lookup_values`).
Free text must also be accepted.

### 7.4 Comment templates [SEEN, exact text]
1. `Grading and Identification of origin as per mounting permits.`
2. `Grading and Identification of origin as per mounting permits. Style #`
3. `Grading and Identification of origin as per mounting permits. Report number engraved.`
4. `Grading and Identification of origin as per mounting permits. Report number engraved. Style #`
5. `Grading & Identification as mounting permits. Mounting description & weight purported by client. Report number engraved.`
6. `Grading & Identification as mounting permits. Mounting description & weight purported by client. Report number engraved. Style #`

Default comment inserted by Magic Wand when comments are empty [SEEN]:
`Grading & Identification as mounting permits. Description and Weights purported by the client.`

When a template containing `Style #` is chosen and the line has a `style`, replace `Style #` with `Style # {style}` [INFERRED; harmless if unused].

### 7.5 Report formats
`CC` was the only value seen (it is the default and appears in the list's Format column). It is most likely the card-size certificate. Seed `CC` and make the list configurable (e.g. `CC` card, `A4` full report) [INFERRED]. The format chooses the PDF template (§9.2).

### 7.6 Builder lists
- **Metal:** Yellow Gold, White Gold, Rose Gold, Gold, Platinum, Silver, Two Tone Gold [Yellow Gold and Gold SEEN]
- **Polish (if):** Partly Rhodium Plated, Rhodium Plated, (blank) [first SEEN]
- **Stone:** Natural Diamonds, Lab Grown Diamonds, Moissanite, Cubic Zirconia [first SEEN]
- **Color suggestions:** D - E, E - F, E - F - G, F - G, G - H, H - I, I - J … [E - F and E - F - G SEEN]
- **Clarity suggestions:** IF, VVS, VVS - VS, VS, VS - SI, SI, I [VVS SEEN]
- **Shape/Cut:** Round Brilliant, Princess, Oval, Pear, Marquise, Emerald, Baguette, Mixed [Round Brilliant SEEN]

---

## 8. Description Builder + Magic Wand [SEEN]

The builder sits below the Finish button. Its inputs, top to bottom:

| # | input | prefill from receipt | example |
|---|---|---|---|
| 1 | Metal (dropdown) | line.metal | Yellow Gold |
| 2 | Item | line.description | Necklace |
| 3 | Polish (if) (dropdown, optional) | empty | Partly Rhodium Plated |
| 4 | Gross weight (g) | line.weight_g | 50.42 |
| 5 | Stone pieces count | line.pcs | 1 |
| 6 | Stone (dropdown) **required** | empty | Natural Diamonds |
| 7 | Gemstones Count (optional) | empty | 1 |
| 8 | Colored Stones Count (optional) | empty | 1 |
| 9 | Carat weight | line.ct_wt | 5.7 |
| | **Magic Wand** button | | |

The wand can run client-side, but **put the generator on the server as well**: `POST /api/description/build` returns the same output, and the same function should be used in tests and in any bulk tools. Persist the inputs to `certificate.builder_state`.

### 8.1 Validation
- Stone empty → error **"Missing Stone"** (the old site used a browser `alert`; return `400 {error: "Missing Stone"}`).
- Item empty → "Missing Item". Weight not a positive number → "Missing Weight". Pcs not a positive integer → "Missing Pieces".

### 8.2 Output (what the wand fills in)
1. **Description** (overwrites the textarea):
```
"One {Metal} {Item}{, Polish}, weighing in total {weight} g., containing {stone list}."
```
2. **Shape/Cut** = `"({pcs}) Round Brilliant"` when Stone is a diamond type. Leave unchanged if it is already filled with something else.
3. **Total Estimated Weight** = the carat weight value (stored as entered, e.g. `5.7`).
4. **Comments** = the default comment (§7.4) **only if comments are empty**.

### 8.3 Item phrasing rules
- Normal item → `"One {Metal} {Item}"`, e.g. "One Yellow Gold Ring", "One Yellow Gold Necklace", "One Yellow Gold Attachment" (plural "Attachments" in the list becomes singular "Attachment" in the sentence; keep a small singular map).
- Item already starting with a count, such as `One Pair of Earrings` or `Two Pair of Bangles`: put the metal after the count word → **"One Gold Pair of Earrings"**, "Two Yellow Gold Pair of Bangles".
- The polish clause is preceded by a comma: "One Yellow Gold Ring, Partly Rhodium Plated, weighing in total …". Without polish: "One Gold Pair of Earrings, weighing in total 5.64 g., containing …".
- Weight is printed as typed, with trailing zeros kept as entered (`40.50` stays `40.50`).

### 8.4 Stone list rules
Build the parts in this **fixed order**, skipping any whose count is empty or 0:
1. `{Words(coloredCount)}({coloredCount}) Colored Stones`
2. `{Words(gemCount)}({gemCount}) Gemstones`
3. `{Words(pcs)}({pcs}) {Stone}`

Join them with `", "`, but put `" & "` before the last part. Plural nouns are kept as-is even when the count is 1. This matches the old output, e.g. "One(1) Colored Stones".

### 8.5 Number to words (Indian-English, title case)
- 1 → `One`, 2 → `Two`, 14 → `Fourteen`, 500 → `Five Hundred`, 562 → **`Five Hundred and Sixty-Two`**
- Hyphenate 21–99 ("Sixty-Two"). Insert "and" after "Hundred" when a remainder follows.
- Support up to 99,99,999 using the Indian system ("One Lakh Twenty Thousand …"). Use "Thousand", "Lakh", "Crore".

### 8.6 Golden examples (use as unit tests; all are real outputs from the videos)
| inputs | expected description |
|---|---|
| Yellow Gold, Ring, Partly Rhodium Plated, 5.25, pcs 2, Natural Diamonds, colored 1 | One Yellow Gold Ring, Partly Rhodium Plated, weighing in total 5.25 g., containing One(1) Colored Stones & Two(2) Natural Diamonds. |
| Yellow Gold, Necklace, Partly Rhodium Plated, 40.50, pcs 500, Natural Diamonds, colored 1, gem 1 | One Yellow Gold Necklace, Partly Rhodium Plated, weighing in total 40.50 g., containing One(1) Colored Stones, One(1) Gemstones & Five Hundred(500) Natural Diamonds. |
| Yellow Gold, Attachments, Partly Rhodium Plated, 11.45, pcs 562, Natural Diamonds, colored 1 | One Yellow Gold Attachment, Partly Rhodium Plated, weighing in total 11.45 g., containing One(1) Colored Stones & Five Hundred and Sixty-Two(562) Natural Diamonds. |
| Gold, One Pair of Earrings, —, 5.64, pcs 14, Natural Diamonds | One Gold Pair of Earrings, weighing in total 5.64 g., containing Fourteen(14) Natural Diamonds. |
| Yellow Gold, Necklace, Partly Rhodium Plated, 50.42, pcs 1, Natural Diamonds | One Yellow Gold Necklace, Partly Rhodium Plated, weighing in total 50.42 g., containing One(1) Natural Diamonds. |
| Yellow Gold, Ring, —, 5.25, pcs 2, Stone empty | error `Missing Stone` |

---

## 9. Public certificate page, PDF, sharing

### 9.1 `GET /cert/:certNo` (public HTML) and `GET /api/public/certificates/:certNo` (JSON) [SEEN]
These work without login (this is what customers and buyers open). They return 404 for unknown, deleted, or **not_finished** certificates. Staff may preview drafts with `?preview=1` while logged in.
Payload: description (also used as the page title), photo URL, cert_no, long_code, Shape/Cut, Total Est. Wt. (`"5.7 Carats"`), Color, Clarity, Comments, lab name/logo, and `pdf_url`.
When the viewer is logged-in staff, also return `can_edit` and `can_delete`, so the page can show **Edit**, **Send on WhatsApp**, and **Delete** under **Download PDF**.

Weight display rule: if `total_est_weight` matches `^\d+(\.\d+)?$`, render `"{value} Carats"`. Otherwise render it as stored (old records already contain "2.75 Carats", so don't double the suffix).

### 9.2 PDF: `GET /api/public/certificates/:certNo/pdf` [SEEN layout content]
Template "CC" (landscape card, single page) [SEEN]:
- lab logo plus "INTERNATIONAL GEMMEXPERTS INSTITUTE INDIA"
- red **"E-COPY"** mark (the downloadable copy is always marked E-COPY; the physically printed card is not) [SEEN/INFERRED]
- report title by type: **"JEWELRY REPORT"** for JD (GS → "GEMSTONE REPORT", LD → "DIAMOND REPORT", RD → "RUDRAKSH REPORT") [JD SEEN]
- Rows: Report No (cert_no), Description, Shape and Cut, Total Est. Weight (bold, with "Carats"), Color, Clarity, Comments
- Photo on the right, or the text **"Image Missing"** if there is none [SEEN]
- Footer "Important notice: This report is subject to IGII's Terms and Conditions … found at {terms_url} …"
- Faint watermark/seal in the background
- Add a **QR code linking to `/cert/{cert_no}`** for verification [INFERRED, strongly recommended]
- Cache the rendered PDF in storage keyed by `cert_id + updated_at`, and regenerate after edits.

`?print=1` returns the version without the E-COPY mark, sized for pre-printed card stock, for staff only (the "Print" button) [INFERRED].

### 9.3 Send on WhatsApp [SEEN button]
`POST /api/certificates/:id/share/whatsapp` returns `{url}`, where
`url = https://wa.me/91{customer.phone}?text={urlencode(template)}`.
Default template: `"Your IGII certificate {cert_no} is ready: {public_url}"`.
The client opens the URL. No WhatsApp API is needed. Log the share in the audit log.

### 9.4 Delete [SEEN button]
`DELETE /api/certificates/:id` (admin) soft-deletes. Its document line keeps `certificate_id` for history.

---

## 10. Sidebar modules not demonstrated [NOT SHOWN]

Build minimal versions and keep them clearly separated so the owner can refine them later.

| module | minimal backend |
|---|---|
| **Upload photos** | `POST /api/photos/inbox` (multi-file). `GET /api/photos/inbox?unassigned=1`. Optional auto-match: if a filename contains a cert_no or serial_no, attach the photo automatically |
| **Scan** | `GET /api/scan/:code` resolves a scanned QR/barcode (cert_no, long_code, alpax, or document number) and returns `{kind:"certificate"\|"document", id}` so the UI can jump to it |
| **Diamond weight estimator** | `POST /api/tools/diamond-weight {shape, length_mm, width_mm, depth_mm}` returns the estimated carats using standard formulas (round: `D² × depth × 0.0061`; oval: `L × W × depth × 0.0062`; others via a factor table). Pure function, no DB |
| **Reports** | `GET /api/reports/certificates?from&to&group_by=day\|customer\|type\|user` returns counts plus total weight. CSV export with `?format=csv` |
| **Billing** | `invoices(customer_id, document_id?, number, date, lines jsonb, subtotal, gst_rate, cgst, sgst, igst, total, status)`. Price per certificate by report type in `price_list`. Generate an invoice from a document (one line per certificate). GST split CGST+SGST for an in-state GSTIN and IGST otherwise. PDF invoice |
| **Account** | `GET/PATCH /api/me` (name, password change) |
| **Administration** | admin only: users CRUD and roles; lab settings (§2.1); lookup lists (§7); comment templates; ID prefixes; PDF terms text |

---

## 11. API summary

```
Auth
POST   /api/auth/login            POST /api/auth/logout        GET /api/me   PATCH /api/me

Dashboard
GET    /api/dashboard

Customers
GET    /api/customers?q=&page=     GET /api/customers/lookup?q=
POST   /api/customers              GET/PATCH/DELETE /api/customers/:id
POST   /api/customers/:id/membership

Documents (Reception)
GET    /api/documents?status=active|closed&q=
POST   /api/documents              GET/PATCH /api/documents/:id
POST   /api/documents/:id/close    POST /api/documents/:id/reopen
GET    /api/documents/:id/receipt.pdf | jobsheet.pdf | certificates.pdf

Certificates
GET    /api/certificates?status&type&q&numbers&customer&issued_from…&page
GET    /api/certificates/resolve?q=
POST   /api/certificates                       (standalone new)
GET    /api/certificates/:id/edit              PATCH /api/certificates/:id
POST   /api/certificates/:id/finish            DELETE /api/certificates/:id
POST   /api/certificates/bulk
POST   /api/certificates/:id/photo             POST /api/certificates/:id/photo/from-inbox
POST   /api/certificates/:id/share/whatsapp
POST   /api/description/build

Photos
POST   /api/photos/inbox   GET /api/photos/inbox   POST /api/photos/:id/crop   POST /api/photos/:id/enhance

Public (no auth)
GET    /cert/:certNo                          GET /api/public/certificates/:certNo
GET    /api/public/certificates/:certNo/pdf   GET /api/public/verify?code=

Tools / reports / billing / admin: see §10
```
Conventions: JSON; errors are `{error: string, details?}` with 400 for validation, 401, 403, 404, and 409 for conflicts. Every list endpoint returns `{items, total, page, page_size}`.

---

## 12. Acceptance scenarios (replay of the videos)

1. **Dashboard** loads with counters, a 14-day chart, the latest 8 certificates, and working View/Edit-by-Cert-ID boxes.
2. **Certificates list** shows "325 found". The status and type chips filter. `numbers=320-325` returns 6 rows. Searching "sattar" returns 324 and 325.
3. **New customer**: Reception → New Customer → phone `9398571984`, name `sairam`, contact `sairam` → "Customer Created." It appears as ID 38, code `IGI2V38USR`, branch 0. Edit shows Address, GST, Default report format = "Latest one used (automatic)", Membership "Not a member!".
4. **New document**: type `9398571984`, and the name and contact auto-fill. Submitted by `trial`, Reception detail `Reception`, Item type `Natural Diamond`, Delivery today. Line `JD | Necklace | 50.42 | 5.7 | 1 | Yellow Gold`. Save → "CREATED DOCUMENT #1000115". The list shows `1000115 | sairam | 1 | 03-12-2026`.
5. **View document 1000115** shows Received "03-12-2026, 04:19 PM", and the line links to certificate `80J003262612` (serial 326, status not_finished).
6. **Finish page** shows Notes from Receipt (report number 1000115, serial 01, pcs 1, ctwt 5.7, metal Yellow Gold, weight 50.42, description Necklace). The builder is pre-filled with Yellow Gold / Necklace / 50.42 / 1 / 5.7.
7. **Magic Wand with Stone empty** returns "Missing Stone".
8. **Magic Wand** with Polish "Partly Rhodium Plated" and Stone "Natural Diamonds" gives Description "One Yellow Gold Necklace, Partly Rhodium Plated, weighing in total 50.42 g., containing One(1) Natural Diamonds.", Shape/Cut "(1) Round Brilliant", Weight "5.7", and Comments set to the default text.
9. Set Color `E - F` and Clarity `VVS`. **Replace Image** uploads a photo, and "Photo saved." appears.
10. **Finish Certificate** shows "Certificate Finished!", Short code 326. **View Certificate** opens `/cert/80J003262612`, which shows the title, photo, the table with "5.7 Carats", and an embedded 1-page PDF with E-COPY, JEWELRY REPORT, and the photo. Download PDF, Edit, Send on WhatsApp, and Delete all work.
11. On an existing finished certificate (325), opening Finish shows the saved values, and re-finishing keeps the original `finished_at`.

---

## 13. Non-functional requirements
- **Concurrency:** number allocation (§3.6) is atomic. Run a test that creates 50 documents in parallel and checks there are no duplicate serials or numbers.
- **Indexes:** `certificates(lab_id, serial_no)`, `(lab_id, cert_no)`, `(lab_id, status, finished_at)`, trigram on `description`, `customers(lab_id, phone)`, `documents(lab_id, status, number)`.
- **Storage:** S3-compatible bucket (or local disk in dev). Serve photos through signed or CDN URLs. Strip EXIF GPS data on upload.
- **Security:** rate-limit the public verify/cert endpoints. Public certificate URLs reveal only finished certificates. Customer phone numbers never appear in public payloads.
- **Backups and audit:** keep the audit log for every certificate change. Certificates are legal documents, so never hard-delete them.
- **Seed script:** one lab (IGI2V, prefix 80J), one admin user, the lookup lists from §7, the comment templates, and counters set so the next document is 1000116 and the next certificate is 327 if you are migrating existing data.