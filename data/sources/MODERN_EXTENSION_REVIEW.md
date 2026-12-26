# 2025–2026 boundary review

Reviewed 6 September 2026. This is a source and implementation review, not a
certification of every contemporary border. A selectable year is not evidence
that its geometry was surveyed in that year. The 2026 frame is necessarily a
partial year, through the review date.

## Rendering policy

- Keep the exact National land surface and coastline. Only ownership and boundary
  overlays may change.
- Distinguish internationally recognized borders, disputed boundaries, and lines
  of military control. An occupation or an assertion of sovereignty does not
  automatically move an international border.
- An announcement, agreement signature, treaty entry into force, physical
  demarcation, and implementation of a territorial transfer are different events.
  A year-level interface still needs enough dated evidence to classify the event.
- Do not promote a 2024 source polygon to "verified 2026" merely by extending its
  validity. Carry-forward geometry needs explicit provenance and an unresolved
  geometry note wherever a subsequent boundary agreement is known.
- A legal decision or textual treaty is evidence for status and chronology. Draw
  revised detailed geometry only when coordinates, a surveyed annex, or a
  georeferenced authoritative map supports it. More vertices do not supply that
  missing evidence.

## Reviewed cases

| Case | Primary evidence | Consequence for the atlas |
| --- | --- | --- |
| Kyrgyzstan–Tajikistan, 2025 | The UN Secretary-General records the state-border treaty signed on 13 March 2025. Tajikistan's Foreign Ministry also lists the signed treaty. | A material boundary settlement occurred. The announcements inspected here do not provide the complete survey coordinates. Mark the agreement in the timeline and keep revised geometry unresolved until an authoritative annex can be acquired; do not present the older line as a verified post-treaty survey. |
| Armenia–Azerbaijan, 2025 | The published initialed peace agreement recognizes former Soviet republican boundaries as international borders in Article I; Articles VI–VII explicitly leave delimitation and subsequent demarcation to further work. | The peace announcement does not establish a wholly new detailed border. Do not invent an extraterritorial corridor or infer a surveyed line from the agreement's title. |
| Gabon–Equatorial Guinea, 2025 | The ICJ judgment of 19 May 2025 determines the legal titles applicable between the states. Paragraph 30 explicitly describes the narrower mandate: the Court was not asked to delimit the land or maritime boundary or directly determine sovereignty. | The judgment and its maps are relevant to the legal basis of the boundary and islands, but must not be treated as a fresh complete cadastral survey or an automatic de facto handover date. |
| Chagos, 2025–2026 | The UK published its Mauritius treaty in May 2025. A 27 July 2026 ministerial answer says discussions on the way forward continue and the existing UK–US Exchange of Notes remains in force. | A signature alone cannot date the implementation of the sovereignty transfer. Do not reassign the islands in the 2025 frame solely from the treaty announcement. Preserve the distinct question of the UK's administration and Mauritius's sovereignty claim. |
| Ukraine, 2026 | On 1 September 2026 the President of the UN General Assembly reaffirmed Ukraine's territorial integrity within internationally recognized borders and called for Russian withdrawal. | A recognized-border layer must not quietly substitute the front line or annexation claims for Ukraine's international boundary. Any control layer needs its own dated source and explicit classification. |

Sources, inspected during this review:

1. [UN, Kyrgyzstan–Tajikistan state-border treaty, 13 March 2025](https://press.un.org/en/2025/sgsm22585.doc.htm).
2. [Tajikistan Ministry of Foreign Affairs, signed cooperation documents, 13 March 2025](https://www.mid.tj/en/main/view/16742/signing-of-new-cooperation-documents-between-the-republic-of-tajikistan-and-the-kyrgyz-republic).
3. [Armenian Ministry of Foreign Affairs, initialed Armenia–Azerbaijan agreement, 11 August 2025](https://www.mfa.am/en/press-releases/2025/08/11/Initialed%2520Arm-Az%2520Peace%2520Agreement%2520text/13394).
4. [ICJ, Gabon/Equatorial Guinea judgment, 19 May 2025](https://api.icj-cij.org/sites/default/files/case-related/179/179-20250519-jud-01-00-en.pdf).
5. [UK, Chagos treaty publication, May 2025](https://www.gov.uk/government/publications/ukmauritius-agreement-concerning-the-chagos-archipelago-including-diego-garcia-cs-mauritius-no12025).
6. [UK Parliament, ministerial answer HL2193, 27 July 2026](https://lordsbusiness.parliament.uk/ItemOfBusiness?businessPaperDate=2026-07-17&itemOfBusinessId=174774&sectionId=50).
7. [UN General Assembly President, Ukraine remarks, 1 September 2026](https://www.un.org/pga/80/2026/09/01/pga-remarks-review-on-the-occasion-of-the-international-day-against-nuclear-tests/).

## Runtime extension

`src/datasets.js` centralizes the supported annual range at 1900–2026 and the
asset path `data/history/world-1900-2026.json`. Share links accept the two new
years while rejecting values outside that range. The annual integration test
requires 127 frames and preserves the selected 2025 or 2026 in a share-link
round trip. These are software checks; they do not establish historical or
survey accuracy.

No new boundary geometry is licensed or ingested by this review document.
Source announcements are retained as evidence links rather than copied maps.
