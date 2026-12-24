---
title: Compliance review workflow
author: Chief Legal Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Approved
project: Executive team expansion
sources: Founder's expansion specification, 2026-12-24
---

# Compliance review workflow

Triggered by `/compliance`, and quarterly.

1. **Profile** (CLO): industry, products, services, business model, customer types, locations, money flows, personal data, employment.
   Read `company-profile.md` and the product.
2. **Applicability** (CLO): for each area, record whether it may apply, why, the evidence, and what's uncertain (`templates/regulatory-assessment.md`):
   company law, consumer protection, employment, data protection, advertising, IP, financial services, subscriptions and
   cancellation, payment services, insurance distribution, AML, and sector licensing. For RentWatch, also housing and
   tenancy law relevant to the product. **Don't assume a regime applies; don't assume it doesn't.**
3. **Sources:** official sources only, with the date checked.
4. **Checklist** (CLO): obligations with owner and due date go in `legal/compliance/`, and dates in the legal obligations calendar (`legal/corporate/`).
5. **Risks:** use `legalrisk add` for gaps.
6. **Report:** the monthly compliance report (`legal/reports/YYYY-MM-compliance.md`), with the disclaimer.
