# Optional website listing import into unit inventory

In the controlled OiK workspace, a System or Super Administrator can open Property → Website Listings. Link to an existing unit if it represents existing stock; otherwise select Import as CRM unit on an available, unlinked listing. Confirm the real unit reference, estate, optional block/phase, title, size, type and verified prices. Rental/lease listings require a confirmed annual rent and the sale price required by the inventory workflow; no website rent price is automatically mapped to a sale price. Sold/rented, withdrawn, suspended, draft, pending or removed listings cannot create available stock through this feature.

The CRM creates and links one unit in a transaction using the standard unit creation workflow. The source ID/revision is retained; the import link is permanent to prevent duplicate imports. Normal title, maintenance, reservation and allocation controls remain. Later website sync updates only the listing snapshot, not CRM inventory. No new environment variables.

Smoke test: create a disposable available website listing, import it into an existing estate/block, verify one CRM Unit Inventory record with the correct source reference, try a repeat import, test a stale revision, test a full block and an unavailable listing, and verify a website edit/removal does not alter the CRM unit.

The import form suggests the same four Unit Inventory categories: House, Plot, Flat and Commercial. Historical website Land and Apartment listings map to Plot and Flat respectively. Review and confirm the actual type before importing; the existing explicit import and duplicate protection are unchanged.
