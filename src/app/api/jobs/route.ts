import type { NextRequest } from 'next/server';
import { route, jsonOk } from '@/lib/api';
import { requireUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { rwandaCoords } from '@/lib/rwanda';
import { createJobSchema, jobFilterSchema } from '@/lib/validators/job';
import { cleanContact } from '@/lib/contact';
import { francsToMinor } from '@/lib/utils';
import { searchJobs } from '@/lib/queries';
import { canonicalSkill } from '@/lib/skills';
import { notifyMatchingSavedSearches } from '@/lib/saved-search';
import { emitAdmin } from '@/lib/admin-realtime';
import { getFeatureFlags } from '@/lib/feature-flags';
import { ApiError } from '@/lib/api';
import { notifyPublicDiscovery } from '@/lib/indexnow';

/** GET /api/jobs — public filtered search. */
export const GET = route(async (req: NextRequest) => {
  const flags = await getFeatureFlags();
  if (!flags.jobsEnabled) return jsonOk({ items: [], total: 0, page: 1, pageSize: 20 });
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const filter = jobFilterSchema.parse(params);
  return jsonOk(await searchJobs(filter));
});

/** POST /api/jobs — post a job/gig (free core action; any logged-in user). */
export const POST = route(async (req: NextRequest) => {
  const flags = await getFeatureFlags();
  if (!flags.hiringEnabled) {
    throw new ApiError('FORBIDDEN', 'Hiring and job posting is currently disabled.');
  }
  const user = await requireUser();
  const input = createJobSchema.parse(await req.json().catch(() => ({})));

  // Only attach a partner that actually exists and is active.
  let partnerId: string | null = null;
  if (input.partnerId) {
    const partner = await prisma.partner.findFirst({
      where: { id: input.partnerId, status: 'ACTIVE' },
      select: { id: true },
    });
    partnerId = partner?.id ?? null;
  }

  // Normalize required skills to canonical taxonomy keys (§10 shared vocabulary).
  const skills = Array.from(new Set(input.skills.map(canonicalSkill).filter(Boolean)));

  const job = await prisma.job.create({
    data: {
      employerId: user.id,
      title: input.title,
      description: input.description,
      requirements: input.requirements?.trim() || null,
      requiredDocuments: input.requiredDocuments,
      type: input.type,
      payMin: input.payMin != null ? francsToMinor(input.payMin) : null,
      payMax: input.payMax != null ? francsToMinor(input.payMax) : null,
      payPeriod: input.payPeriod,
      location: input.location,
      ...rwandaCoords(input.latitude, input.longitude),
      ...(cleanContact(input.contactInfo) ? { contactInfo: cleanContact(input.contactInfo)! } : {}),
      skills,
      partnerId,
    },
    select: { id: true, title: true, description: true, type: true, location: true, skills: true },
  });

  // Adopt BUYER→EMPLOYER on first job (never downgrade an existing role). Fires
  // only for BUYER, so an ADMIN who posts a job keeps ADMIN — `role === 'EMPLOYER'`
  // is not "has posted a job" (see the note in /api/listings).
  if (user.role === 'BUYER') {
    await prisma.user.update({ where: { id: user.id }, data: { role: 'EMPLOYER' } });
  }

  // Notify seekers whose saved searches match — evaluated live, not batched (§8).
  await notifyMatchingSavedSearches({ ...job, employerId: user.id });

  // Admin activity ticker parity with listing.created (rule 6 gap).
  await emitAdmin('job.created', `New ${job.type === 'GIG' ? 'gig' : 'job'}: ${job.title}`);
  notifyPublicDiscovery([`/jobs/${job.id}`]);

  return jsonOk({ id: job.id }, { status: 201 });
});
