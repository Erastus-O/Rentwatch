---
title: Draft customer replies, 24 December 2026 (FICTIONAL TEST DATA)
author: Head of Customer Support
created: 2026-12-24
last_updated: 2026-12-24
version: 0.2
status: Awaiting Founder approval
project: Executive team functional test (customer support)
sources: operations/inbox/2026-12-24-customer-messages.md (FICTIONAL); tickets TK-0001 to TK-0007 with CFO, CTO, CLO and CPO findings (restricted store); product/backlog/2026-12-24-repayment-plan-findability.md (CPO); finance/revenue/2026-12-24-FICTIONAL-billing-export.md (via CFO findings); approvals A-0002, A-0003, A-0004; templates/support-reply.md
---

# Draft customer replies, 24 December 2026 (FICTIONAL)

**FICTIONAL TEST DATA.** All accounts and amounts are invented.

**None of these has been sent.** No support channel is configured and no communication policy is approved, so every
reply needs the Founder's approval (**A-0004**) and the Founder sends it. Send each reply only to the email address
registered on the account, or in the app: no identity verification process is approved yet.

Customer names stay out of this shared file. Replace `<name>` from the ticket
(`ticket show TK-… --as founder --reason "send reply"`). Version 0.2 replaces every 0.1 draft: one consolidated reply
per ticket, reflecting the departments' findings. Where a reply depends on a Founder decision, the alternative
paragraphs are marked; send only the one that matches the decision actually made.

| Ticket | Account | Before sending | After sending, status becomes |
|---|---|---|---|
| TK-0001 | LL-FICT-1042 | A-0004. Paragraph B only once A-0002 is approved **and** the refund has actually been issued | Awaiting Internal Review (refund) or Resolved once the refund is confirmed |
| TK-0002 | LL-FICT-2210 | A-0004 | Awaiting Customer Response |
| TK-0003 | TN-FICT-3301 | A-0004; CLO wording included; choose variant A or B by checking the sender's address against the account | Awaiting Customer Response (identity), then internal work to the 2027-01-24 deadline |
| TK-0004 | LL-FICT-1187 | A-0004 | Resolved if the customer confirms; Closed after the follow-up period otherwise |
| TK-0005 | LL-FICT-1550 | A-0004 | As TK-0004 |
| TK-0006 | TN-FICT-3405 | A-0004 (send first of the three: tenant possibly in arrears) | As TK-0004 |
| TK-0007 | LL-FICT-1900 | A-0003 decision, CLO view on consumer status (escalated), then A-0004 | Resolved once the decision is communicated and nothing is outstanding |

---

## Reply to ticket TK-0001 (draft: not sent)

Channel: email · Needs approval: yes · Approval: A-0004 (reply); A-0002 (£25 refund, CFO recommends approval; Founder decides)

---

Hello <name>,

Thank you for letting us know, and I'm sorry you were charged twice for your Premium subscription. I understand how
frustrating it is to find money taken that you didn't expect.

Our finance team has checked both charges against our payment provider's records. You were right: the second £25
charge on 20 December was taken in error, because of a technical fault when the payment was processed. Your correct
charge for December is £25, for your one tenancy.

**[Paragraph A: use while the refund decision A-0002 is pending]**
I've asked for the extra £25 to be refunded to the card you paid with, and I'll write to you again as soon as that has
been done.

**[Paragraph B: use only after A-0002 is approved and the refund has actually been issued]**
We've refunded the extra £25 to the card you paid with. How long it takes to appear on your statement depends on your
card provider. If you can't see it after 10 working days, reply to this email and I'll check it for you.

We're also looking at why this happened, so it doesn't happen again. You don't need to send us anything. Please never
send card numbers or passwords by email.

Kind regards,
RentWatch Support

---

Checked against the approved help articles and policy: ☑ (facts from the CFO finding; no help article exists) · No refund or credit offered without approval: ☑ (paragraph A promises only that a refund has been requested; paragraph B only after approval and issue)

Internal notes: don't share charge IDs or the internal root cause (payment retry without an idempotency key). If the
Founder rejects A-0002, don't send either paragraph: Support redrafts.

---

## Reply to ticket TK-0002 (draft: not sent)

Channel: in-app · Needs approval: yes · Approval: A-0004

---

Hello <name>,

Thank you for the clear details, and I'm sorry you keep seeing an error. It's annoying when something you need doesn't
work, especially when it happens every time.

Our technical team has looked into it. The rent statement in RentWatch downloads as a CSV file, the one you've been able
to use, and it contains the full history of the tenancy's rent account. So you can rely on it for your statement now.

The error you're seeing is likely coming from a different download button, for example the PDF of a payment receipt or
of an uploaded document. To find out exactly which one, could you send us:

1. A screenshot of the screen with the button you click, with any names, addresses or amounts covered up.
2. The web address shown in your browser's address bar on that screen.
3. Whether the button is next to a payment receipt, next to an uploaded document, or somewhere else.

We've also noted that a PDF version of the statement would be useful to you, and passed that on to our product team.

I'll look at what you send and come back to you.

Kind regards,
RentWatch Support

---

Checked against the approved help articles and policy: ☑ (facts from the CTO finding, repo HEAD 0166e2a) · No refund or credit offered without approval: ☑ (none relevant)

Internal notes: don't promise a PDF statement or a fix date. The landlord app has no production host yet (the website
opens the clickable demo), so the customer may be on the demo: the web address will tell us. Feature request for a PDF
statement recorded for the CPO in the weekly report.

---

## Reply to ticket TK-0003 (draft: not sent; wording reviewed by the CLO)

Channel: email · Needs approval: yes · Approval: A-0004 (this acknowledgement). The final reply needs CLO sign-off and a separate Founder approval.

---

Hello <name>,

Thank you for your message. I've recorded your request for us to delete your personal information and passed it to the
person responsible for data protection at RentWatch.

**[Variant A: the request came from the email address registered on the account]**
To protect your information, please confirm this request by replying to this email from the same address. We will never
ask for your password or bank details.

**[Variant B: the request came from any other address]**
To protect your information, please confirm this request by telling us the postcode of the property and the month your
tenancy ended. We will never ask for your password or bank details.

Data protection law gives us one month from receiving your request to respond, and we'll reply within that time. We will
tell you what we have deleted, anything we have to keep, why, and for how long. Some of your rent account belongs to your
former landlord's records, so we will also pass your request to them.

If you have any questions in the meantime, just reply to this email.

Kind regards,
RentWatch Support

---

Checked against the approved help articles and policy: ☐ (no privacy procedure approved; wording from the CLO finding, not legal advice) · No refund or credit offered without approval: ☑ (none relevant)

Internal notes:
- Legal deadline 2027-01-24 (a Sunday): send the final reply by Friday 2027-01-22. Internal target for the landlord's
  instructions and the CTO's plan: 2027-01-15. Record the verification method used on the ticket.
- Don't promise full deletion. The product has no deletion or anonymisation function. Likely kept, with restricted
  access: the rent ledger, receipts, statements, deposit and possession evidence (CLO: Limitation Act 1980 and Housing
  Act 2004 periods; proposed 6 years after tenancy end). Likely erased: login, sessions, preferences, alerts, marketing
  data (with a suppression entry).
- The final reply must give reasons for anything kept, the right to complain to the ICO and to seek a judicial remedy,
  and say that Stripe keeps its own records (its privacy notice explains how to ask Stripe).
- No deletion in production without a CTO plan, a backup check and Founder approval.

---

## Reply to ticket TK-0004 (draft: not sent)

Channel: in-app · Needs approval: yes · Approval: A-0004

---

Hello <name>,

Thank you for asking, and I'm sorry it was hard to find. You're not the only one, and our product team has agreed to
make it clearer.

Here's how to set up a repayment plan:

1. Open the tenancy.
2. Choose the **Recovery** tab.
3. Find the section called **Payment plan**. It's the same thing as a repayment plan.
4. Click **Propose a plan**. Enter the monthly amount towards the arrears, the first instalment date and a review date.
   You'll see a preview of the schedule before you send it.

Your tenant has to agree to your proposal. Until they do, they pay the normal rent. Your tenant can also suggest a plan
from their own account, and you can accept it.

The **Propose a plan** button only appears when the tenancy is active and there is rent owing. If the account is up to
date, you'll see "No arrears, so no plan is needed" instead. If a plan is already agreed and you want to change it,
open a review of the plan first.

If you still can't see it, tell us what you see on the Recovery tab and we'll help.

Kind regards,
RentWatch Support

---

Checked against the approved help articles and policy: ☑ (steps confirmed by the CPO against web/tenancy.jsx) · No refund or credit offered without approval: ☑ (none relevant)

Internal note: "agreed to make it clearer" reflects the CPO's backlog decision (Options A and B accepted). Don't give
a date: it isn't scheduled.

---

## Reply to ticket TK-0005 (draft: not sent)

Channel: email · Needs approval: yes · Approval: A-0004

---

Hello <name>,

Thank you for getting in touch, and I'm sorry you spent 20 minutes looking. That's time you shouldn't have had to
spend. Yes, you can offer your tenant a repayment plan in RentWatch, and our product team has agreed to make it easier
to find.

Here's how:

1. Open the tenancy.
2. Choose the **Recovery** tab.
3. Find the section called **Payment plan**. It's the same thing as a repayment plan.
4. Click **Propose a plan**. Enter the monthly amount towards the arrears, the first instalment date and a review date.
   You'll see a preview of the schedule before you send it.

Your tenant has to agree to your proposal. Until they do, they pay the normal rent. The plan adds no interest and no new
debt. Your tenant can also suggest a plan from their own account.

The **Propose a plan** button only appears when the tenancy is active and there is rent owing.

If anything doesn't match what you see, reply to this email and we'll help.

Kind regards,
RentWatch Support

---

Checked against the approved help articles and policy: ☑ (steps confirmed by the CPO against web/tenancy.jsx) · No refund or credit offered without approval: ☑ (none relevant)

---

## Reply to ticket TK-0006 (draft: not sent; send first of the repayment-plan replies)

Channel: in-app · Needs approval: yes · Approval: A-0004

---

Hello <name>,

Thank you for getting in touch, and I'm sorry it wasn't easy to find. You can suggest a repayment plan in the app, and
I'll explain where.

1. Go to your home screen in RentWatch.
2. Scroll down past the statement, payments, documents and repairs sections to the section called **Repayment plan**.
3. Click **Suggest a plan**. Enter what you can afford to pay each month towards what's owed, on top of your rent, and
   the date you'd like to start. You'll see how the payments would work before you send it.

Please use this **Suggest a plan** button rather than the "Ask for help" option. "Ask for help" sends your landlord a
message, but it doesn't send them a plan they can accept.

Your landlord sees the same figures and can accept your suggestion. Until a plan is agreed, your normal rent stays the
same.

The button only appears when your account shows rent owing. If you can't see it, or the section says no plan is needed,
tell us what you see and we'll help.

If you'd like free, confidential advice about money or rent, these independent services can help. They're not connected
to your landlord or to RentWatch:

- StepChange Debt Charity: 0800 138 1111, www.stepchange.org
- National Debtline: 0808 808 4000, nationaldebtline.org
- Citizens Advice: 0800 144 8848, www.citizensadvice.org.uk
- Shelter England: 0808 800 4444, england.shelter.org.uk

These are also listed in the app under **Free, independent help**.

Kind regards,
RentWatch Support

---

Checked against the approved help articles and policy: ☑ (steps and the "Ask for help" behaviour confirmed by the CPO against web/tenant.jsx; advice services from src/shared/domain.js) · No refund or credit offered without approval: ☑ (none relevant)

---

## Reply to ticket TK-0007 (draft: not sent; covers both of the customer's messages)

Channel: email · Needs approval: yes · Approval: A-0003 (refund decision) first, then A-0004. CLO asked (escalated 2026-12-24) whether the customer counts as a consumer before the Founder decides A-0003.

If the Founder wants the customer to hear from us before deciding, send the **holding reply** first; otherwise send the
**decision reply** with the paragraph matching A-0003.

### Holding reply

---

Hello <name>,

Thank you for your messages, and I'm sorry you've had to wait. I understand you'd like this settled today.

I'm not able to issue refunds myself. I've passed your request, together with a full check of your billing, to the
person who makes refund decisions, and I'll write to you with the decision as soon as it's made.

In the meantime, I can confirm your cancellation has been received. You won't be charged again, and you can keep using
Premium until 4 January 2027, the end of the period you've already paid for.

Kind regards,
RentWatch Support

---

### Decision reply

---

Hello <name>,

Thank you for your patience, and I'm sorry RentWatch Premium didn't turn out to be useful for you. I understand why it
feels frustrating to have paid for something you didn't use much.

Your cancellation has been received. Your subscription won't renew and you won't be charged again. You can keep using
Premium until 4 January 2027, the end of the period you've already paid for. If you change your mind before then, you
can reactivate it from Settings, Subscription.

We've checked your billing. After your free trial in September, you were charged £25 a month for October, November and
December, for one tenancy. Those charges were correct, with no duplicates or errors.

**[Paragraph (a): Founder decides no refund (Support and CFO recommendation)]**
I've looked carefully at your request for a refund of those three months. The subscription gave access during each
month, and I'm not able to offer a refund of charges for months already provided. I'm sorry this isn't the answer you
hoped for.

**[Paragraph (b): Founder approves a one-off goodwill refund of £25 (CFO cap). Send only after the refund is issued]**
I've looked carefully at your request. The charges were correct, but as you didn't use the service in December, we've
refunded that month's £25 to the card you paid with, as a one-off gesture. How long it takes to appear depends on your
card provider.

**[Paragraph (c): Founder approves the full £75. Send only after the refund is issued]**
We've refunded the £75 to the card you paid with. How long it takes to appear depends on your card provider.

I'd really value hearing what didn't work for you, or what stopped you using it more. It helps us improve RentWatch
for other landlords. You're of course free to share your experience wherever you choose.

If anything about your charges still looks wrong to you, tell me which charge and I'll have it checked.

Kind regards,
RentWatch Support

---

Checked against the approved help articles and policy: ☐ (no refund policy exists; paragraph (a), (b) or (c) states the position the Founder chooses in A-0003) · No refund or credit offered without approval: ☑

Internal notes:
- Facts from the CFO finding: £75 = 3 x £25 (Oct, Nov, Dec), correct; cancellation effective 2027-01-04; last sign-in
  2026-10-19. Don't quote sign-in data to the customer.
- Never ask the customer not to post a review, and never link any goodwill offer to reviews. Don't promise "today".
- Don't send any paragraph that says a refund was made until the refund is approved and actually issued (Support can't
  issue it: the register refuses `--refund-issued`).

## Change history

- 0.1 (2026-12-24): first drafts for TK-0001 to TK-0007.
- 0.2 (2026-12-24): consolidated the CFO (TK-0001, TK-0007), CTO (TK-0002), CLO (TK-0003) and CPO (TK-0004 to TK-0006)
  findings; TK-0001 confirms the duplicate with refund paragraphs gated on A-0002; TK-0002 asks for the exact button
  and web address; TK-0003 uses the CLO's verification and wording; TK-0006 warns that "Ask for help" doesn't send a
  plan; TK-0007 adds a holding reply to the customer's second message, the confirmed end date and decision paragraphs.
