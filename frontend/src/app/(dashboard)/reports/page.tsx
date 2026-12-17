import { PhaseModuleNotice } from "@/components/modules/PhaseModuleNotice";

export default function ReportsPage() {
  return (
    <PhaseModuleNotice
      title="Reports"
      phaseLabel="Phase 7"
      description="Downloadable PDF and CSV reports with data coverage scope and historical comparisons."
      requirements={[
        "PostgreSQL-backed executive PDF & CSV exports with generation dates and crawl coverage",
        "Project audit summaries, score explanations, new/lost/broken backlinks, and recommended actions",
      ]}
    />
  );
}
