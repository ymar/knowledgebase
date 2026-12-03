import type { PropertyDef } from './schema';

/**
 * The starter types every new workspace gets its own copy of (same as the seed
 * migrations 0002 + 0003). Copies get the id '<id>__<workspace id>'.
 */
export const DEFAULT_TYPES: {
  id: string;
  name: string;
  slug: string;
  icon: string;
  color: string;
  sort: number;
  properties: PropertyDef[];
  /** Date property used on daily notes, if any. */
  dayKey?: string;
}[] = [
  { id: 'type_note', name: 'Note', slug: 'note', icon: 'file-text', color: '#2563eb', sort: 1, properties: [] },
  {
    id: 'type_task', name: 'Task', slug: 'task', icon: 'check-square', color: '#0f766e', sort: 2, dayKey: 'date',
    properties: [
      { key: 'done', label: 'Done', kind: 'checkbox' },
      { key: 'date', label: 'Date', kind: 'date' },
      { key: 'deadline', label: 'Deadline', kind: 'date' },
      { key: 'time', label: 'Time', kind: 'time' },
      { key: 'status', label: 'Status', kind: 'select', options: ['Not started', 'Next up', 'In progress', 'Blocked'] },
      { key: 'priority', label: 'Priority', kind: 'select', options: ['Low', 'Medium', 'High'] },
      { key: 'context', label: 'Context', kind: 'relation', multiple: true },
      { key: 'repeat', label: 'Repeat', kind: 'select', options: ['Daily', 'Weekdays', 'Chosen days', 'Weekly', 'Monthly', 'Yearly'] },
      { key: 'repeat_days', label: 'Repeat on', kind: 'multiselect', options: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] },
      { key: 'repeat_from', label: 'Repeat from', kind: 'select', options: ['Schedule', 'Completion'] },
      { key: 'estimate', label: 'Estimate', kind: 'duration' },
      { key: 'depends', label: 'Depends on', kind: 'relation', multiple: true, target: 'task' },
    ],
  },
  {
    id: 'type_person', name: 'Person', slug: 'person', icon: 'user', color: '#e11d48', sort: 3,
    properties: [
      { key: 'email', label: 'Email', kind: 'text' },
      { key: 'phone', label: 'Phone', kind: 'text' },
      { key: 'company', label: 'Company', kind: 'text' },
      { key: 'birthday', label: 'Birthday', kind: 'date' },
      { key: 'website', label: 'Website', kind: 'url' },
    ],
  },
  {
    id: 'type_project', name: 'Project', slug: 'project', icon: 'briefcase', color: '#7c3aed', sort: 4, dayKey: 'due',
    properties: [
      { key: 'status', label: 'Status', kind: 'select', options: ['Idea', 'Active', 'Paused', 'Done'] },
      { key: 'due', label: 'Due', kind: 'date' },
      { key: 'url', label: 'Link', kind: 'url' },
    ],
  },
  {
    id: 'type_book', name: 'Book', slug: 'book', icon: 'book', color: '#059669', sort: 5,
    properties: [
      { key: 'author', label: 'Author', kind: 'text' },
      { key: 'status', label: 'Status', kind: 'select', options: ['To read', 'Reading', 'Finished'] },
      { key: 'rating', label: 'Rating', kind: 'number' },
      { key: 'url', label: 'Link', kind: 'url' },
    ],
  },
  {
    id: 'type_weblink', name: 'Weblink', slug: 'weblink', icon: 'globe', color: '#0891b2', sort: 6,
    properties: [
      { key: 'url', label: 'Link', kind: 'url' },
      { key: 'site', label: 'Site', kind: 'text' },
      { key: 'description', label: 'Description', kind: 'text' },
    ],
  },
  {
    id: 'type_goal', name: 'Goal', slug: 'goal', icon: 'target', color: '#d97706', sort: 7,
    properties: [
      { key: 'status', label: 'Status', kind: 'select', options: ['Active', 'Paused', 'Achieved', 'Dropped'] },
      { key: 'week', label: 'Week of', kind: 'date' },
      { key: 'parent', label: 'Part of', kind: 'relation', target: 'goal' },
      { key: 'target', label: 'Target date', kind: 'date' },
    ],
  },
  {
    id: 'type_page', name: 'Page', slug: 'page', icon: 'layout', color: '#475569', sort: 8,
    properties: [
      { key: 'layout', label: 'Layout', kind: 'select', options: ['Document', 'Checklist', 'Journal', 'Board', 'Timeline', 'Icebox', 'Social', 'Folder'] },
    ],
  },
  {
    id: 'type_post', name: 'Post', slug: 'post', icon: 'message', color: '#db2777', sort: 9, dayKey: 'date',
    properties: [
      { key: 'platform', label: 'Platform', kind: 'select', options: ['X', 'LinkedIn', 'Instagram', 'YouTube', 'Newsletter', 'Blog'] },
      { key: 'status', label: 'Status', kind: 'select', options: ['Idea', 'Draft', 'Scheduled', 'Posted'] },
      { key: 'date', label: 'Date', kind: 'date' },
      { key: 'link', label: 'Link', kind: 'url' },
    ],
  },
];
