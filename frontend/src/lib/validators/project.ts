import { z } from "zod";

export const createProjectSchema = z.object({
  name: z.string().min(2, "Website name must be at least 2 characters."),
  domain: z
    .string()
    .min(3, "Enter a public domain name (e.g. example.com).")
    .refine(
      (val) => !val.toLowerCase().includes("localhost"),
      "Localhost domains are not permitted."
    ),
  industry: z.string().min(2, "Industry is required."),
  company_name: z.string().optional(),
  description: z.string().optional(),
  contact_email: z
    .union([z.string().email("Invalid contact email."), z.literal("")])
    .optional(),
  target_keywords_csv: z.string().optional(),
  competitor_domains_csv: z.string().optional(),
  max_pages: z.number().int().min(1).max(10000),
  max_depth: z.number().int().min(1).max(15),
  concurrency: z.number().int().min(1).max(16),
  delay_seconds: z.number().min(0.2).max(30),
  respect_robots_txt: z.boolean(),
});

export const addCompetitorSchema = z.object({
  domain: z.string().min(3, "Enter a competitor domain."),
  name: z.string().optional(),
});

export type CreateProjectFormValues = z.infer<typeof createProjectSchema>;
export type AddCompetitorFormValues = z.infer<typeof addCompetitorSchema>;
