# Manual Sales Pipeline movements
In the controlled CRM Sales Pipeline, drag an opportunity card to any other standard stage (Enquiry, Qualified, Offer, Won or Lost). On mobile or using a keyboard, select a destination using the card's Move to menu. Only users with edit permission for that specific opportunity can move it. Unknown historical statuses remain read-only for reconciliation.

Closing an opportunity as Won or Lost, and reopening a closed opportunity, require a reason. Each successful move saves the status and latest manual movement (from, to, reason, actor and timestamp), and appends an audit event. Concurrent stale moves are rejected.

Manual movement is for commercial pipeline reporting: it does not approve financial claims, create/modify subscriptions, unlock titles, reserve/allocate property, or issue documents. Existing transaction workflow protections remain independent. Existing automatic reservation-to-offer and deed-to-won updates remain in place for eligible open opportunities. A manual Won affects pipeline reporting, not payment or ownership records. A deal may be moved back from Won even after legal completion; the linked transaction is not reversed. 
