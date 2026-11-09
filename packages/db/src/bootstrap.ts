import { and, eq, sql } from "drizzle-orm";

import type { SynthesisRecipe } from "@agng/shared";

import type { Database } from "./client.js";
import { synthesisTemplates, users, workspaceMembers, workspaces } from "./schema.js";

export interface BuiltInSynthesisTemplate {
  recipe: SynthesisRecipe;
  name: string;
  description: string;
  promptVersion: string;
  templateConfiguration: Record<string, unknown>;
}

export const BUILT_IN_SYNTHESIS_TEMPLATES: readonly BuiltInSynthesisTemplate[] = [
  {
    recipe: "synthetic_architecture",
    name: "Synthetic Architecture",
    description:
      "Organizes canonical operators and registers while marking explicit architecture separately from inference.",
    promptVersion: "agng-synthesis-v2",
    templateConfiguration: {
      preserveVariants: true,
      sections: [
        "Methodology and contextual status",
        "Canonical operators and naming",
        "Relationally local field modulation and availability",
        "Registers, monad, nodal capacity, node, mode, mood, and token",
        "Nodalization, renodalization, thresholds, and accessibility transitions",
        "Phenomenology: attention, salience, charge, resonance, and action",
        "Relation, topology, and analogy",
        "Resonance, consonance, and dissonance",
        "Epistemic guardrails and speculative language",
        "Archive and differential trace",
        "Ethics and the Good",
        "Physics and cosmology",
        "Anthropology and social form",
        "Operational hygiene",
      ],
    },
  },
  {
    recipe: "comprehensive_synthesis",
    name: "Comprehensive Synthesis",
    description:
      "Produces a reader-facing integration with revision-backed, claim-level citations.",
    promptVersion: "agng-synthesis-v2",
    templateConfiguration: { preserveVariants: true, includeLimitations: true },
  },
  {
    recipe: "glossary",
    name: "Glossary",
    description:
      "Collects canonical terms, aliases, attested definitions, source locations, conflicts, and notes.",
    promptVersion: "agng-synthesis-v2",
    templateConfiguration: { sort: "canonical_term", includeUnresolvedConflicts: true },
  },
  {
    recipe: "cross_document_comparison",
    name: "Cross-Document Comparison",
    description:
      "Compares agreements, differences, developments, reversals, and unresolved questions.",
    promptVersion: "agng-synthesis-v2",
    templateConfiguration: { comparisonUnit: "claim", preserveMinorityVariants: true },
  },
  {
    recipe: "chronology",
    name: "Chronology",
    description: "Traces dated conceptual development only where source dates support ordering.",
    promptVersion: "agng-synthesis-v2",
    templateConfiguration: { requireSourceDates: true, markUncertainOrdering: true },
  },
  {
    recipe: "contradiction_variant_map",
    name: "Contradiction and Variant Map",
    description:
      "Maps incompatible statements, changing terminology, deprecated names, and possible reconciliations without forcing closure.",
    promptVersion: "agng-synthesis-v2",
    templateConfiguration: { forceConsensus: false, labelReconciliationAsInference: true },
  },
  {
    recipe: "custom_synthesis",
    name: "Custom Synthesis",
    description:
      "Uses a user-supplied goal and outline within the same evidence and citation contract.",
    promptVersion: "agng-synthesis-v2",
    templateConfiguration: { requireGoal: true, allowOutline: true },
  },
] as const;

export interface BootstrapWorkspaceInput {
  email: string;
  name: string;
  workspaceName: string;
  workspaceSlug?: string;
}

export interface BootstrapWorkspaceResult {
  userId: string;
  tenantId: string;
  workspaceSlug: string;
}

export async function bootstrapWorkspace(
  db: Database,
  input: BootstrapWorkspaceInput,
): Promise<BootstrapWorkspaceResult> {
  const email = normalizeEmail(input.email);
  const name = requireText(input.name, "name", 200);
  const workspaceName = requireText(input.workspaceName, "workspace name", 200);
  const workspaceSlug = normalizeWorkspaceSlug(input.workspaceSlug ?? workspaceName);

  return db.transaction(async (transaction) => {
    const [insertedUser] = await transaction
      .insert(users)
      .values({ email, name })
      .onConflictDoNothing()
      .returning({ id: users.id });
    const user =
      insertedUser ??
      (
        await transaction
          .select({ id: users.id })
          .from(users)
          .where(sql`lower(${users.email}) = ${email}`)
          .limit(1)
      )[0];
    if (!user) throw new Error("Unable to create or resolve the user identity.");

    const [insertedWorkspace] = await transaction
      .insert(workspaces)
      .values({ slug: workspaceSlug, name: workspaceName })
      .onConflictDoNothing({ target: workspaces.slug })
      .returning({ id: workspaces.id, slug: workspaces.slug });
    const workspace =
      insertedWorkspace ??
      (
        await transaction
          .select({ id: workspaces.id, slug: workspaces.slug })
          .from(workspaces)
          .where(eq(workspaces.slug, workspaceSlug))
          .limit(1)
      )[0];
    if (!workspace) throw new Error("Unable to create or resolve the workspace.");

    if (!insertedWorkspace) {
      const [existingMembership] = await transaction
        .select({ role: workspaceMembers.role })
        .from(workspaceMembers)
        .where(
          and(eq(workspaceMembers.tenantId, workspace.id), eq(workspaceMembers.userId, user.id)),
        )
        .limit(1);
      if (existingMembership?.role !== "owner") {
        throw new Error("The requested workspace slug is already assigned to another owner.");
      }
    } else {
      await transaction.insert(workspaceMembers).values({
        tenantId: workspace.id,
        userId: user.id,
        role: "owner",
      });
    }

    for (const template of BUILT_IN_SYNTHESIS_TEMPLATES) {
      await transaction
        .insert(synthesisTemplates)
        .values({
          tenantId: workspace.id,
          createdByUserId: user.id,
          isBuiltIn: true,
          ...template,
        })
        .onConflictDoUpdate({
          target: [synthesisTemplates.tenantId, synthesisTemplates.recipe, synthesisTemplates.name],
          set: {
            description: template.description,
            promptVersion: template.promptVersion,
            templateConfiguration: template.templateConfiguration,
            isBuiltIn: true,
            deletedAt: null,
          },
        });
    }

    const [membership] = await transaction
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.tenantId, workspace.id), eq(workspaceMembers.userId, user.id)))
      .limit(1);
    if (membership?.role !== "owner")
      throw new Error("Workspace owner membership was not created.");

    return { userId: user.id, tenantId: workspace.id, workspaceSlug: workspace.slug };
  });
}

export function normalizeWorkspaceSlug(value: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLocaleLowerCase("en-US")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 63)
    .replace(/-+$/u, "");
  if (slug.length >= 2) return slug;
  throw new TypeError("workspace slug must contain at least two ASCII letters or digits.");
}

function normalizeEmail(value: string): string {
  const email = value.trim().toLocaleLowerCase("en-US");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || email.length > 320) {
    throw new TypeError("email must be a valid address.");
  }
  return email;
}

function requireText(value: string, label: string, maximum: number): string {
  const text = value.trim();
  if (text.length === 0 || text.length > maximum) {
    throw new TypeError(`${label} must contain between 1 and ${maximum} characters.`);
  }
  return text;
}
