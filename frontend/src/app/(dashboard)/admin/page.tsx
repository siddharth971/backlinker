import { PhaseModuleNotice } from "@/components/modules/PhaseModuleNotice";

export default function SuperAdminPage() {
  return (
    <PhaseModuleNotice
      title="Super Admin Console"
      phaseLabel="Phase 4 & 7"
      description="Platform-wide curated source management and multi-tenant system operations."
      requirements={[
        "Curated source database CRUD, verification status approval, and category tagging",
        "Platform health monitoring across PostgreSQL, Redis, and Celery workers",
      ]}
    />
  );
}
