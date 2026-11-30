// Public policies. Each statement describes what the platform does today, and says so plainly where something is not done.
// Review by the operator (and legal counsel for privacy and terms) is expected before relying on these texts.
import { CONTACT_EMAIL } from "../legal";

export interface Policy { slug: string; title: string; summary: string; body: string[] }

export const POLICIES: Policy[] = [
  { slug: "aims-and-scope", title: "Aims and scope", summary: "What Scholarly is for.",
    body: [
      "Scholarly is an open repository for research manuscripts. Authors deposit a manuscript; it receives a permanent Scholarly identifier of the form VLN-YYYY-XXXXXX and a public landing page once published.",
      "Scholarly accepts work from any research field. Every manuscript goes through automated screening, an editorial check and peer review before it can be published. Peer review is not a statement that the research is correct, and a record is shown as peer reviewed only when completed reviews are recorded for it.",
      "A record is shown as peer reviewed only when at least one completed peer review is recorded for it. Its record type is shown on every article page.",
    ] },
  { slug: "editorial-policy", title: "Editorial policy", summary: "How manuscripts move from submission to publication.",
    body: [
      "Every submission is checked for file safety, then screened automatically, then read by a human editor. Automated screening can only flag a manuscript for human review. It cannot accept, reject or publish anything. Every accept, reject and revision decision is made and recorded by a named human editor.",
      "Each manuscript has a record type: repository record, preprint or journal article. Every record goes to peer review before it can be accepted. The type is set by an editor during editorial screening and is shown publicly.",
      "Editors cannot handle, decide on or publish a manuscript they submitted or authored. Editorial decisions are recorded with the editor's identity and the time, and cannot be edited afterwards.",
      "A submission fee is paid after upload, and screening starts once it is paid (see the fees page). The fee has no part in the editorial decision. If a paper is rejected, part of the fee is kept and the rest is refunded.",
    ] },
  { slug: "peer-review", title: "Peer review policy", summary: "How peer review works when it is used.",
    body: [
      "Peer review applies to every record: a manuscript cannot be accepted, whatever its record type, until a peer review has been completed. Records published before this rule, and any record with no completed review recorded, are labelled that way and are not shown as peer reviewed.",
      "The default model is double-anonymous: reviewers do not see author names or affiliations and authors do not see reviewer identities. An administrator can set single-anonymous or open review. The model used for a manuscript is fixed when review starts.",
      "Reviewers must hold the reviewer role, declare any conflict of interest when they accept an invitation, and cannot review a manuscript they submitted or authored. Submitted reviews cannot be edited or deleted.",
      "A submission cannot be accepted until at least one review is completed. A paper is shown as peer reviewed only when completed reviews are recorded for it.",
      "Authors receive reviews only after the editor has made a decision. Confidential comments to the editor are never shown to authors.",
    ] },
  { slug: "publication-ethics", title: "Publication ethics", summary: "Standards expected of authors, editors and reviewers.",
    body: [
      "Authors must have the right to submit the work, must have the permission of all co-authors, and must declare conflicts of interest, funding and data availability on the submission form. These declarations are stored with the manuscript.",
      "Editors and reviewers must declare conflicts and recuse themselves. The platform blocks the obvious cases (own manuscripts) automatically; other conflicts rely on honest declaration.",
      "Concerns about a published or submitted work can be raised with the editorial office. See the complaints and corrections policies.",
    ] },
  { slug: "research-integrity", title: "Research integrity policy", summary: "How integrity concerns are handled.",
    body: [
      "Automated screening looks for missing declarations, statistical or methodological concerns, high textual overlap and attempts to manipulate the screening model. Each finding is a prompt for a human to look. None is a finding of misconduct.",
      "Where an editor believes misconduct may have occurred, the matter is handled through the corrections and retraction processes. Scholarly does not currently run formal investigations of institutions or authors.",
    ] },
  { slug: "authorship", title: "Authorship policy", summary: "Who may be listed as an author.",
    body: [
      "Authors are people who made a substantial contribution to the work and agree to be accountable for it. The submission form records each author's contribution using the CRediT role taxonomy.",
      "An AI system cannot be an author. The submission form rejects author names that are AI tools. Use of AI tools is declared separately in the AI disclosure.",
      "An ORCID iD is shown as verified only if the author signed in through ORCID to prove they own it. Other ORCID iDs are shown as unverified.",
    ] },
  { slug: "ai-policy", title: "AI policy", summary: "AI use by authors and by Scholarly.",
    body: [
      "Authors must declare AI tools used in the research or writing: the tool, version, purpose, extent and how the authors verified the output. Declarations are shown on the article page.",
      "Scholarly itself uses a third-party AI model to screen submissions. The manuscript text (up to about 40,000 characters), title, abstract and declarations are sent to an external AI service (Google Gemini, Groq or Anthropic). Authors must consent to this before they can submit.",
      "The AI model produces structured findings only. It cannot accept, reject, publish or peer review a manuscript, and its output is never described as peer review. Every AI run, its prompt version and its findings are stored and visible to editors.",
    ] },
  { slug: "similarity", title: "Plagiarism and similarity policy", summary: "How textual overlap is checked.",
    body: [
      "Scholarly compares each manuscript with the other manuscripts held on the platform. It does not search the wider web or commercial databases. A low result therefore does not show that a manuscript is original.",
      "High overlap is a signal for editor review, not proof of plagiarism. Authors may be asked to explain overlap before a decision is made.",
    ] },
  { slug: "conflict-of-interest", title: "Conflict of interest policy", summary: "Declaring and handling conflicts.",
    body: [
      "Authors declare conflicts of interest at submission. Reviewers declare conflicts when they accept an invitation; a reviewer who reports a conflict must decline.",
      "Editors and administrators are blocked by the platform from handling, deciding on, reviewing or publishing their own manuscripts.",
    ] },
  { slug: "funding", title: "Funding policy", summary: "Declaring funding.",
    body: [
      "Authors declare funding on the submission form, and may list funders and grant numbers individually. Funding sources are shown on the article page. A statement that there was no funding is a valid declaration.",
      "Funders have no role in editorial decisions at Scholarly.",
    ] },
  { slug: "data-availability", title: "Data availability policy", summary: "Data sharing statements.",
    body: [
      "Every submission includes a data availability statement. Scholarly does not host research datasets. Authors should link to data in an appropriate repository.",
    ] },
  { slug: "corrections", title: "Corrections policy", summary: "How published records are corrected.",
    body: [
      "A published record is never silently edited. Changes are made through a public, permanent notice: erratum, correction or addendum. The notice states what changed and when.",
      "Only an administrator can issue a notice. The reason is kept in the audit log. Earlier versions of a record remain available in the version history.",
    ] },
  { slug: "retraction", title: "Retraction and withdrawal policy", summary: "When a record is retracted.",
    body: [
      "A record can be retracted or withdrawn after publication, or marked with an expression of concern. The record stays public and carries a prominent notice explaining the action. It is not deleted.",
      "Certificates issued for a retracted or withdrawn record are marked as retracted on the verification page.",
    ] },
  { slug: "copyright", title: "Copyright policy", summary: "Who owns what.",
    body: [
      "Authors keep copyright in their work. By depositing, authors give Scholarly the right to host, display, index and preserve the work under the licence they select.",
      "Authors confirm on submission that they have the right to upload the work. Anyone who believes a record infringes their copyright should write to the editorial office. An administrator can restrict a record while a complaint is assessed.",
    ] },
  { slug: "licensing", title: "Licensing policy", summary: "Licences offered to authors.",
    body: [
      "Authors choose a licence at submission: CC BY 4.0, CC BY-NC 4.0, CC BY-NC-ND 4.0, or all rights reserved (Scholarly then holds only a licence to host and display the work). The licence is shown on the article page and in its machine-readable metadata.",
    ] },
  { slug: "privacy", title: "Privacy policy", summary: "What data Scholarly handles.",
    body: [
      "Scholarly (scholarly-publications.com) is a repository for research manuscripts. This policy explains what the website and the Scholarly Admin app collect, why, who receives it and what choices you have.",
      "Google user data: if you choose Sign in with Google, Scholarly receives your basic Google account details: your name, email address and profile picture link, with an account identifier. It does not ask to read your Gmail, Drive, Calendar or contacts.",
      "How Google user data is used: to create your account, sign you in, name you on your account and records, and send messages about your submissions and account. It is stored with our database and sign-in provider, Supabase. Administrators can see your name and email address. Your name and email address may be passed to Razorpay to fill in the payment form when you pay, and your email address is used by our mail service to send you messages. Your name appears publicly where you are listed as an author or named on a certificate.",
      "Scholarly does not sell Google user data, use it for advertising or use it to train AI models. Scholarly's use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.",
      "Other information you give us: your name, age, phone number, institution and ORCID iD; your password if you sign up with email (held by the sign-in provider); manuscripts, files, author details and declarations; reviews; and payment records.",
      "Information recorded automatically: decisions, reviews, payments and account actions are kept in an audit history. Our hosting provider processes technical data such as your IP address to deliver the site. If a page crashes, an error report is written to the server logs.",
      "Cookies and device storage: your sign-in session and display preferences are stored in your browser or the app. If you arrive through a referral link, a cookie remembers the referral code for 30 days, and administrators can see which registrations and submissions came through it.",
      "AI processing: with your consent, manuscript text, title, abstract and declarations are sent to external AI services (Google Gemini, Groq or Anthropic) for screening and for suggested submission details. Anything written in the manuscript, including names, is part of that text. Each service handles it under its own terms, and some service tiers allow the provider to keep it, have people review it or use it to improve its products.",
      "Other services: Supabase (database, sign-in and file storage), Vercel (hosting), Razorpay (payments; Scholarly does not receive or store card numbers), the mail service we send through (Google's Gmail), ORCID (if you connect your iD), Zenodo (published records, including the file, author names, affiliations and verified ORCID iDs, may be deposited there to register a DOI) and Crossref (DOIs in reference lists are looked up).",
      "Publication: published records, including author names, affiliations and the manuscript, are public. They and their audit history are part of the permanent scholarly record. Reviewer identities are never shown publicly.",
      "Retention and your choices: account information is kept while your account is open. You can ask to see, correct or delete your personal data, or to close your account. Some information may be kept where it belongs to a published record or a payment record, or where the law requires it. You can also remove Scholarly's access in your Google Account settings; this does not by itself delete data already held.",
      "Changes to this policy will be published on this page.",
      CONTACT_EMAIL ? `Questions and requests about personal data: write to ${CONTACT_EMAIL}.` : "Requests about personal data can be sent to the editorial office.",
    ] },
  { slug: "terms", title: "Terms of use", summary: "Rules for using Scholarly.",
    body: [
      "You may use Scholarly to read published records and, with an account, to submit work you have the right to submit. You must provide accurate information and must not upload malicious files or attempt to manipulate screening.",
      "Scholarly is a scholarly repository. It is not an accreditation body, and its certificates are platform records only. Scholarly may restrict or retract a record, and may suspend accounts that breach these terms.",
    ] },
  { slug: "complaints", title: "Complaints policy", summary: "How to complain.",
    body: [
      "Scholarly does not yet have an online complaints form. Complaints about a decision, a record or the conduct of editors, reviewers or authors should be sent to the editorial office using the contact details on the About page; if none are shown there, the office has not published them yet.",
      "Scholarly does not guarantee a response time.",
    ] },
  { slug: "appeals", title: "Appeals policy", summary: "Challenging an editorial decision.",
    body: [
      "An author who disagrees with a rejection can write to the editorial office, giving reasons. There is no automated appeal form. An administrator may reopen the manuscript for a fresh editorial decision, which the platform records as an override with a stated reason. An appeal does not guarantee a different outcome.",
    ] },
  { slug: "archiving", title: "Archiving and preservation policy", summary: "Long-term availability.",
    body: [
      "Published records, all versions and their file fingerprints are kept in Scholarly's storage and are not deleted. Scholarly does not currently deposit its content with an external preservation service. If it does, this page will say which one.",
    ] },
  { slug: "advertising", title: "Advertising policy", summary: "Advertising on Scholarly.",
    body: ["Scholarly does not currently carry advertising. If that changes, this page will say so."] },
];
export const policyBySlug = (s: string) => POLICIES.find((p) => p.slug === s) ?? null;
