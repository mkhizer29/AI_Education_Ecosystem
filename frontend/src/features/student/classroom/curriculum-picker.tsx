"use client";

import type { CurriculumCatalog } from "@/lib/api/types";

import { findTopicPath, listTopicPaths, type TopicPath } from "../lib/curriculum";

type Option = { id: string; label: string };

/**
 * Examination board → qualification → subject → topic selection, driven entirely by
 * `GET /curriculum/catalog`. Changing a higher level selects the first topic beneath it.
 */
export function CurriculumPicker({
  catalog,
  topicId,
  onTopicChange,
}: {
  catalog: CurriculumCatalog;
  topicId: string;
  onTopicChange: (topicId: string) => void;
}) {
  const paths = listTopicPaths(catalog);
  const current = findTopicPath(catalog, topicId) ?? paths[0];
  if (!current) return null;

  const board = catalog.boards.find((b) => b.board_id === current.boardId);
  const qualification = board?.qualifications.find(
    (q) => q.qualification_id === current.qualificationId,
  );
  const subject = qualification?.subjects.find((s) => s.subject_id === current.subjectId);

  const pickFirst = (match: (p: TopicPath) => boolean) => {
    const next = paths.find(match);
    if (next) onTopicChange(next.topicId);
  };

  const levels: {
    id: string;
    label: string;
    value: string;
    options: Option[];
    onChange: (value: string) => void;
  }[] = [
    {
      id: "board",
      label: "Exam board",
      value: current.boardId,
      options: catalog.boards.map((b) => ({ id: b.board_id, label: b.name })),
      onChange: (v) => pickFirst((p) => p.boardId === v),
    },
    {
      id: "qualification",
      label: "Qualification",
      value: current.qualificationId,
      options: (board?.qualifications ?? []).map((q) => ({ id: q.qualification_id, label: q.name })),
      onChange: (v) => pickFirst((p) => p.qualificationId === v),
    },
    {
      id: "subject",
      label: "Subject",
      value: current.subjectId,
      options: (qualification?.subjects ?? []).map((s) => ({
        id: s.subject_id,
        label: s.syllabus_code ? `${s.name} (${s.syllabus_code})` : s.name,
      })),
      onChange: (v) => pickFirst((p) => p.subjectId === v),
    },
    {
      id: "topic",
      label: "Topic",
      value: current.topicId,
      options: (subject?.topics ?? []).map((t) => ({ id: t.topic_id, label: t.name })),
      onChange: onTopicChange,
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {levels.map((level) => (
        <label key={level.id} className="block min-w-0">
          <span className="mb-1 block text-xs font-medium text-muted">{level.label}</span>
          <select
            value={level.value}
            onChange={(e) => level.onChange(e.target.value)}
            className="w-full truncate rounded-lg border border-border bg-surface px-3 py-2 text-sm shadow-xs outline-none transition-colors hover:border-violet-300 focus-visible:border-violet-500 focus-visible:ring-2 focus-visible:ring-violet-500/30 dark:hover:border-violet-700"
          >
            {level.options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}
