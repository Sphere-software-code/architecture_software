# How a studio runs an interior project, and what that means for this app

Research done 2026-12-15, aimed at residential interiors in India (flats like SPH-1). The page version, with the
order of work drawn out, is the "Interior project research" artifact. Most sources are studio and vendor guides,
job listings and student notes, not standards: the order below is common practice, and a site can differ.

## The stages

The app's 10 stages (Brief → Handover) match how studios describe the job. They line up with the RIBA Plan of
Work (0 Strategic definition … 6 Handover, 7 Use) and with the Council of Architecture's fee stages (concept,
preliminary/sanction drawings, working drawings and tender, construction, completion). Fees are paid by stage:
usually an advance, then payments at concept sign-off, working drawings, during the work, and the balance at
handover. Sources disagree on the percentages, so none are given here.

The client signs off three times before site work: the layout and concept, the design and materials (after the
3D views), and the BOQ and budget. Signing off early is what cuts later revisions. Site work is built only from
drawings stamped Good for Construction (GFC), numbered and dated, with one current revision; a change on site goes
back through the studio.

## The order of work on site

Top-down and dirty before clean:

1. Demolition, then civil changes (walls, chasing, levelling). Chase only once the electrical and plumbing layouts are fixed.
2. Concealed plumbing and electrical first fix; AC piping after the electrical (AC installers do not do the power point).
3. Waterproofing of wet areas, then a ponding test: drain plugged, 25-50 mm of water, 24 h minimum, 48 h preferred; a fail means repair and a fresh full test.
4. False ceiling before the floor, so dusty overhead work and scaffolding stay off the finished floor.
5. Putty and primer before the floor goes down.
6. Flooring and tiling, then protected while later trades work.
7. Sizes re-checked before carpentry and modular units are cut (factories take about 1-4 weeks).
8. Carpentry install, then the first coat of paint.
9. Electrical final fix, AC units, sanitary fixtures.
10. Final coat and touch-ups after the fittings, so fixing them does not mark it.
11. Curtains and blinds, deep clean, snag walk, handover (walkthrough, keys, warranties, manuals).

## What changed in the app because of this

- New template `residential_interior_full` (seeds/004): 31 steps from brief to handover, 36 prerequisites. It adds the
  design steps and the three client sign-offs, GFC drawings, BOQ and work orders, the ponding test, putty & primer,
  the size check, and paint split into first and final coats. False ceiling now comes before flooring.
- The first template (18 site steps) is retired (migration 003, `retired_on`), not deleted: SPH-1's tasks keep
  their link. The tasks page offers only templates in use, and warns when a project already has tasks.
- Approvals moved up to follow Drawings in the build order: sign-offs attach to drawing revisions and to the
  sign-off steps.
- tests/template.test.ts checks the new order.

## Who would use it, and for what

| Role | On a real job | In the app now | Missing |
|---|---|---|---|
| Principal | wins the job, sets fees, signs off designs, watches delays and money | projects, stage timeline, task board | money; a view of what is late across projects |
| Project lead | runs the job day to day, books vendors, chases sign-offs | team, stages, tasks with alerts, vendors on tasks | approvals, work orders |
| Designer | brief, concept, drawings, selections, BOQ | rooms and measurements, the design steps | drawings register, BOQ, material list |
| Site supervisor | daily on site: progress photos, checks, ponding test, snags, vendors | site visits with measurements and problems | phone access (site is SSH-only), photos, daily report |
| Accounts | client stage payments, vendor bills (running bills, retention) | nothing | payments |
| Client | brief, three sign-offs, payments, wants progress | nothing (staff-only site) | a way to see progress and sign off |
| Vendors | get a work order and drawings, do the work, bill | directory, trades, tasks they are on | work orders, issued drawings |

## Gaps, in the order they would be built

1. Drawings register: GFC stamp, revisions, superseded (schema and rules ready; next section).
2. Approvals tied to the sign-off steps (schema ready). Possible rule: a sign-off step can't be done before its approval is approved.
3. BOQ, then quotes and work orders (`boq_item` exists; quotes and work orders need tables).
4. Daily site report with photos: visits already have a "progress" purpose; photos wait for file storage (Phase 4).
5. Needs the owner's decision: phone access for site staff, client payments and vendor bills, change orders (what changed, who asked, cost, time, client OK), a client view.

## Sources

- RIBA Plan of Work 2020: https://www.designingbuildings.co.uk/wiki/RIBA_Plan_of_Work_2020
- CoA schedule of payment: https://www.architectureideas.info/?p=425 ; scale of charges: https://houseconstructionindia.blogspot.com/2009/02/architect-stages-of-payment.html?m=0
- Interior design steps in India: https://www.designcafe.com/blog/home-interiors/interior-design-guide-with-designcafe/ , https://www.studiomatrx.org/for-designers/project-timeline
- Finishing order (ceiling, putty, floor, first coat, fittings, final coat): https://www.studiomatrx.org/students/build-your-own-house-india/flooring-finishes-painting-india
- Ponding test: https://www.studiomatrx.org/guides/bathroom-waterproofing-inspection-india , https://www.ardex.co.nz/pdf/tech%20bulletins/TB266.001_Flood_Testing_of_Ardex_Waterproofing_Membranes.pdf
- GFC drawings and revisions: https://www.studiomatrx.org/students/build-your-own-house-india/concept-to-working-drawings-india , https://www.bluentcad.com/blog/what-are-gfc-drawings
- Modular kitchen lead times: https://www.beautifulhomes.asianpaints.com/blogs/how-modular-kitchen-installation-works
- Site supervisor duties (daily photo reports, snag lists): https://app.qureos.com/jobs/interior-site-supervisor-1760020676103 , https://www.freelancer.com.au/projects/interior-design/interior-site-supervisor-sonipat-haryana
- Fees and payment schedules: https://www.nobroker.in/interiors/design-guides/interior-designer-costs-in-india/
- Running bills and retention (bank interior tenders): https://sbi.co.in/webfiles/uploads/files_2425/191220241521-Tender-Interior%20works-Pasmamula.pdf
- Sign-offs and change orders: https://pro.houzz.com/pro-learn/blog/how-to-manage-scope-creep , https://blog.designfiles.co/interior-design-approvals/
- Indian interior software (what clients are used to): https://interioros-app-landingpage.pages.dev/ , https://rdash.io/?p=32029 , https://www.getapp.co.uk/software/2389233/decorflow
