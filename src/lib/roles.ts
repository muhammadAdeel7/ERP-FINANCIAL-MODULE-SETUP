/** User roles: what someone may do (permissions.ts), shown with a short explanation. */
export const ROLES: [string, string, string][] = [
  ["admin", "Administrator", "Everything, including users and setup"],
  ["accountant", "Accountant (maker)", "Enters and posts documents; cannot approve own journals or payments"],
  ["approver", "Approver (checker)", "Approves journals and payments entered by others"],
  ["tax_filer", "Tax filer", "Settles sales tax, deposits withholding, files returns"],
  ["viewer", "Viewer (read only)", "Can look, cannot change anything"],
];
