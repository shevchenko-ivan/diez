import { PageShell } from "@/shared/components/PageShell";
import { PageHeader } from "@/shared/components/PageHeader";
import { Music, Users, Eye, EyeOff, Archive, Flag, Clock, ListMusic } from "lucide-react";
import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { hasEnvVars } from "@/lib/utils";

export const metadata = {
  title: "Адмін-панель — Diez",
};

const EMPTY = { published: 0, drafts: 0, archived: 0, pending: 0, reports: 0, tabs: 0, artists: 0, isAdmin: false };

async function getStats() {
  if (!hasEnvVars) return EMPTY;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return EMPTY;

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("is_admin")
    .eq("id", user.id)
    .single();

  if (!profile?.is_admin) return EMPTY;

  const [pub, drf, arc, pend, art] = await Promise.all([
    admin.from("songs").select("id", { head: true, count: "exact" }).eq("status", "published"),
    admin.from("songs").select("id", { head: true, count: "exact" }).eq("status", "draft"),
    admin.from("songs").select("id", { head: true, count: "exact" }).eq("status", "archived"),
    admin.from("songs").select("id", { head: true, count: "exact" }).eq("status", "pending"),
    admin.from("artists").select("id", { head: true, count: "exact" }),
  ]);

  // song_reports is added by migration 026 — tolerate its absence pre-migration.
  let reports = 0;
  const rep = await admin.from("song_reports").select("id", { head: true, count: "exact" }).eq("status", "open");
  if (!rep.error) reports = rep.count ?? 0;

  // tab_drafts is added by migration 039 — same tolerance.
  let tabs = 0;
  const tab = await admin.from("tab_drafts").select("id", { head: true, count: "exact" }).eq("status", "ready");
  if (!tab.error) tabs = tab.count ?? 0;

  return {
    published: pub.count ?? 0,
    drafts: drf.count ?? 0,
    archived: arc.count ?? 0,
    pending: pend.count ?? 0,
    reports,
    tabs,
    artists: art.count ?? 0,
    isAdmin: true,
  };
}

export default async function AdminPage() {
  const stats = await getStats();

  if (!stats.isAdmin) {
    redirect("/");
  }

  return (
    <PageShell maxWidth="5xl" footer={false}>
      <PageHeader title="Адмін-панель" subtitle="Керування контентом платформи" />

        {/* Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-12">
          <StatCard icon={<Eye size={18} />} label="Опубліковано" value={stats.published} color="var(--orange)" href="/admin/songs" />
          <StatCard icon={<EyeOff size={18} />} label="Чернетки" value={stats.drafts} color="#6366f1" href="/admin/songs?tab=draft" />
          <StatCard icon={<Archive size={18} />} label="В архіві" value={stats.archived} color="var(--text-muted)" href="/admin/songs?tab=archived" />
          <StatCard icon={<Users size={18} />} label="Виконавці" value={stats.artists} color="#10b981" href="/admin/artists" />
        </div>

        {/* Entity cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <EntityCard
            href="/admin/songs"
            icon={<Music size={32} />}
            title="Пісні"
            description="Додавання, редагування, публікація та видалення пісень"
            count={stats.published + stats.drafts + stats.archived}
            countLabel="всього"
            color="var(--orange)"
          />
          <EntityCard
            href="/admin/artists"
            icon={<Users size={32} />}
            title="Виконавці"
            description="Фото, жанр, біографія та керування виконавцями"
            count={stats.artists}
            countLabel="виконавців"
            color="#10b981"
          />
          <EntityCard
            href="/admin/reports"
            icon={<Flag size={32} />}
            title="Скарги"
            description="Скарги користувачів на пісні та модерація"
            count={stats.reports}
            countLabel="відкритих"
            color="#dc3c3c"
          />
          <EntityCard
            href="/admin/songs?tab=pending"
            icon={<Clock size={32} />}
            title="На модерації"
            description="Пісні від користувачів, що чекають перевірки"
            count={stats.pending}
            countLabel="на перевірці"
            color="#6366f1"
          />
          <EntityCard
            href="/admin/tabs"
            icon={<ListMusic size={32} />}
            title="Таби на погодження"
            description="Згенеровані таби: прослухати, поправити, погодити або замовити новий"
            count={stats.tabs}
            countLabel="чекають"
            color="var(--orange)"
          />
        </div>
    </PageShell>
  );
}

function StatCard({
  icon, label, value, color, href,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  color: string;
  href?: string;
}) {
  const content = (
    <>
      <div style={{ color }}>{icon}</div>
      <div>
        <div className="text-3xl font-bold tracking-tighter" style={{ color: "var(--text)" }}>{value}</div>
        <div className="text-xs font-bold tracking-widest uppercase mt-0.5" style={{ color: "var(--text-muted)" }}>{label}</div>
      </div>
    </>
  );

  if (href) {
    return (
      <Link href={href} className="te-surface te-pressable p-5 flex flex-col gap-3" style={{ borderRadius: "1.25rem" }}>
        {content}
      </Link>
    );
  }

  return (
    <div className="te-surface p-5 flex flex-col gap-3" style={{ borderRadius: "1.25rem" }}>
      {content}
    </div>
  );
}

function EntityCard({
  href, icon, title, description, count, countLabel, color,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  count: number;
  countLabel: string;
  color: string;
}) {
  return (
    <Link
      href={href}
      className="te-surface te-pressable p-8 flex flex-col gap-4 group"
      style={{ borderRadius: "1.5rem" }}
    >
      <div className="flex items-start justify-between">
        <div style={{ color }}>{icon}</div>
        <span className="text-xs font-mono font-bold opacity-50" style={{ color: "var(--text-muted)" }}>
          {count} {countLabel}
        </span>
      </div>
      <div>
        <h2 className="text-2xl font-bold tracking-tight mb-2" style={{ color: "var(--text)" }}>{title}</h2>
        <p className="text-sm leading-snug" style={{ color: "var(--text-muted)", opacity: 0.8 }}>{description}</p>
      </div>
      <div className="text-xs font-bold tracking-widest uppercase mt-auto" style={{ color }}>
        Перейти →
      </div>
    </Link>
  );
}
