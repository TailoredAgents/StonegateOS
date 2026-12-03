/** Enable only after the compatible API and worker have deployed. */
export function isStaffDailyWorkflowEnabled(): boolean {
  return process.env["STAFF_DAILY_WORKFLOW_ENABLED"] === "1";
}
