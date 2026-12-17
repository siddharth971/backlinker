import { PhaseModuleNotice } from "@/components/modules/PhaseModuleNotice";

export default function OpportunitiesPage() {
  return (
    <PhaseModuleNotice
      title="Opportunities"
      phaseLabel="Phase 4"
      description="Curated source database, verified submission discovery, and local TF-IDF relevance scoring."
      requirements={[
        "Curated directory, citation, publication, and partnership sources managed locally",
        "Live verification of submission page availability without fabricated URLs",
        "Local topic relevance scoring with zero external AI or SEO APIs",
      ]}
    />
  );
}
