-- Expense claims live only in the Coho Finance Portal (Kimberley, 3 Dec 2026). Coho Drive no longer takes them.
-- "not valid": rows already saved are left alone (their read rule in form_submissions_read stays); new or changed
-- rows cannot be expense claims.
alter table public.form_submissions add constraint form_submissions_no_expense_claims
  check (form_type <> 'expense_reimbursement') not valid;

update public.features set label = 'Timesheets and checklists',
  description = 'Fortnightly timesheet and land pre-inspection checklist (own forms). Approving them needs Timesheet approvals.'
  where code = 'forms';
update public.features set description = 'Read only: see timesheets and checklists waiting. Edit: approve, authorise or return them.'
  where code = 'approvals';
