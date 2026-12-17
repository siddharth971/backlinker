import { PhaseModuleNotice } from "@/components/modules/PhaseModuleNotice";

export default function SubmissionsPage() {
  return (
    <PhaseModuleNotice
      title="Submissions"
      phaseLabel="Phase 5"
      description="Human-approved directory and publication submission workflows with Playwright assistance."
      requirements={[
        "Target form inspection, business info autofill preview, and mandatory approval gating",
        "Strict prohibition against CAPTCHA, login, or anti-bot bypassing (switches to Needs Manual Action)",
        "Duplicate submission prevention and post-submission publication verification",
      ]}
    />
  );
}
