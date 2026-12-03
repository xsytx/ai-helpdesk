// A course's card (story 16): code, name, credits and hours, the description,
// every program and semester where it is taught, and student reviews
// (stories 17-18).
import { courseDescription, courseFromSlug, useCourse, type CoursePlace } from "@/features/courses/api";
import { useLocale } from "@/i18n/LocaleContext";
import { Button } from "@/shared/ui/Button";
import { Card } from "@/shared/ui/Card";
import { Mascot } from "@/shared/ui/Mascot";
import { PageSkeleton } from "@/shared/ui/Skeleton";
import { ArrowLeft, MessagesSquare, PenLine } from "lucide-react";
import { useState } from "react";
import { useAuth } from "@/app/AuthContext";
import { isStaffRole } from "@/features/moderation/api";
import { DescriptionForm } from "@/features/courses/components/CoursesAdminSection";
import { Link, useParams } from "react-router-dom";
import { fill, kindKey, levelKey } from "@/features/courses/labels";
import { CourseReviews } from "@/features/courses/components/CourseReviews";
import { SemesterCourses } from "@/features/courses/components/SemesterCourses";
import { usePageTitle } from "@/shared/lib/pageTitle";

const PLACES_SHOWN = 3;

export function CoursePage() {
  const { t, locale } = useLocale();
  const { code: slug = "" } = useParams();
  const code = courseFromSlug(slug);
  const { data: course, isPending, isError } = useCourse(code);
  usePageTitle(course ? `${course.code} ${course.name}` : code);
  const { user } = useAuth();
  const staff = isStaffRole(user?.role);
  // Staff write the description right here.
  const [editing, setEditing] = useState(false);
  // A course taught in many programs makes a long list: the first few, then "Show all".
  const [allPlaces, setAllPlaces] = useState(false);

  const back = (
    <Link to="/courses" viewTransition className="tap relative inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:underline dark:text-primary">
      <ArrowLeft className="h-4 w-4" />
      {t("courseBack")}
    </Link>
  );

  if (isPending) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        {back}
        <PageSkeleton rows={2} />
      </div>
    );
  }
  if (isError || !course) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        {back}
        <Card className="flex items-center gap-3 text-sm text-primary">
          <Mascot mood="sad" size="sm" />
          {t("courseNotFound")}
        </Card>
      </div>
    );
  }

  const description = courseDescription(course, locale);
  // One line per program/year/track; a course may sit in a semester and in a list.
  const groups = new Map<string, CoursePlace[]>();
  for (const p of course.places) {
    const key = `${p.program_code}|${p.year}|${p.track}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {back}
      <Card className="space-y-4">
        <div className="flex items-start gap-4">
          <div className="flex h-16 min-w-16 shrink-0 items-center justify-center rounded-2xl bg-brand px-3 text-center font-mono text-sm font-bold leading-tight text-white">
            {course.code}
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-primary">{course.name}</h1>
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs font-medium">
              <span className="rounded-lg bg-background-2 px-2 py-1 text-primary">{fill(t("coursesEcts"), { n: course.ects })}</span>
              <span className="rounded-lg bg-background-2 px-2 py-1 text-primary">
                {fill(t("courseHoursDetail"), { t: course.theory, p: course.practice || "0", h: course.hours })}
              </span>
            </div>
          </div>
        </div>

        {/* No description: students see nothing; staff can add one here. */}
        {description ? <p className="whitespace-pre-wrap text-sm text-primary">{description}</p> : null}
        {staff && editing ? <DescriptionForm course={course} onCard onClose={() => setEditing(false)} /> : null}

        {/* One row: "Discuss on the forum" and, for staff, the description link. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button asChild size="sm" variant="secondary">
          <Link to={`/forum?q=${encodeURIComponent(course.code)}`} viewTransition>
            <MessagesSquare className="h-4 w-4" />
            {t("courseDiscuss")}
          </Link>
        </Button>
        {staff && !editing ? (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="tap relative inline-flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs font-semibold text-brand hover:bg-background-2 dark:text-primary"
            >
              <PenLine className="h-3.5 w-3.5" />
              {t(description ? "courseEditDescription" : "courseAddDescription")}
            </button>
        ) : null}
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-label">{t("courseTaughtIn")}</h2>
        {groups.size === 0 ? (
          <p className="text-sm text-label">{t("courseNotTaught")}</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {[...groups.values()].slice(0, allPlaces ? undefined : PLACES_SHOWN).map((list) => {
              const p = list[0];
              return (
                <li key={`${p.program_code}-${p.year}-${p.track}`} className="py-2.5 text-sm">
                  <Link
                    to={`/courses?program=${p.program_code}&year=${p.year}&track=${encodeURIComponent(p.track)}&sem=${list.find((x) => x.semester > 0)?.semester ?? "all"}`}
                    viewTransition
                    className="tap relative font-semibold text-primary hover:underline"
                  >
                    {p.program_title} · {p.lang}
                  </Link>
                  {/* Phones: just the entry year; the level and portal code on wider screens. */}
                  <span className="text-label">
                    <span className="max-sm:hidden"> · {t(levelKey(p.level))} · {p.program_code}</span> · {p.year}
                    {p.track && !/^main/i.test(p.track) ? ` · ${p.track}` : ""}
                  </span>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {list.map((x, i) => (
                      <span
                        key={i}
                        className={
                          x.kind
                            ? "rounded-lg bg-amber-50 px-2 py-0.5 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
                            : "rounded-lg bg-green-50 px-2 py-0.5 text-xs text-green-700"
                        }
                      >
                        {x.semester > 0 ? `${fill(t("coursesSemester"), { n: x.semester })} · ` : ""}
                        {x.kind ? (
                          x.semester > 0 ? (
                            <>
                              {t(kindKey(x.kind))}
                              {/* The slot's own name ("Track electives 2") repeats the kind: computers only. */}
                              {x.label ? <span className="max-sm:hidden"> ({x.label})</span> : null}
                            </>
                          ) : (
                            `${t("courseInList")}: ${t(kindKey(x.kind))}`
                          )
                        ) : (
                          t("courseRequired")
                        )}
                      </span>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {groups.size > PLACES_SHOWN ? (
          <button
            type="button"
            onClick={() => setAllPlaces((v) => !v)}
            aria-expanded={allPlaces}
            className="tap relative mt-2 text-sm font-semibold text-brand hover:underline dark:text-primary"
          >
            {allPlaces ? t("courseShowFewerPlaces") : fill(t("courseShowAllPlaces"), { n: groups.size })}
          </button>
        ) : null}
      </Card>

      <CourseReviews code={course.code} />

      {/* The rest of the semester, to move between courses. */}
      <SemesterCourses code={course.code} places={course.places} />
    </div>
  );
}
