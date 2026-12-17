import Link from "next/link";
import { ArrowRight, Layers } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export function PhaseModuleNotice({
  title,
  phaseLabel,
  description,
  requirements,
}: {
  title: string;
  phaseLabel: string;
  description: string;
  requirements: string[];
}) {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        </div>
        <Badge variant="outline">{phaseLabel}</Badge>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-ring" />
            <CardTitle>Module Scheduled in Roadmap</CardTitle>
          </div>
          <CardDescription>
            LinkPilot never displays fabricated numbers or simulated metrics. Real PostgreSQL data will populate this view as soon as this phase engine is enabled.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <p className="text-sm font-medium">Implemented capabilities upon completion:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              {requirements.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <div className="pt-2">
            <Button asChild variant="outline">
              <Link href="/websites">
                Manage Websites & Domain Verification
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
