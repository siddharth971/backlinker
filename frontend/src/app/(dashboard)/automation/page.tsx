import { PhaseModuleNotice } from "@/components/modules/PhaseModuleNotice";

export default function AutomationPage() {
  return (
    <PhaseModuleNotice
      title="Automation"
      phaseLabel="Phase 6"
      description="Celery & Redis scheduled crawling, 3-day backlink monitoring, score recalculation, and monthly reports."
      requirements={[
        "Per-project schedules stored in automation_rules and tracked in automation_runs",
        "Redis distributed task locking to prevent duplicate concurrent jobs",
        "Retry management, cancellation, and progress tracking",
      ]}
    />
  );
}
