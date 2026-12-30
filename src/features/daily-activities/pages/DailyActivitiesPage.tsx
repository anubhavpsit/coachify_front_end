import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Tabs as TabsPrimitive } from 'radix-ui'
import { History, UserRound, Users } from 'lucide-react'
import AttachmentPreviewModal from '@/components/common/AttachmentPreviewModal'
import ConfirmDialog from '@/components/common/ConfirmDialog'
import PageHeader from '@/components/common/PageHeader'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { NativeSelect } from '@/components/ui/native-select'
import { ROLES } from '@/constants/roles'
import { useAsync } from '@/hooks/useAsync'
import { useBeforeUnload } from '@/hooks/useBeforeUnload'
import { usePermission } from '@/permissions'
import { PERMISSIONS as P } from '@/permissions/keys'
import ClassTab from '../components/ClassTab'
import DateBar from '../components/DateBar'
import HistoryTab from '../components/HistoryTab'
import StudentEntriesTab from '../components/StudentEntriesTab'
import { todayISO } from '../schemas/activityForm'
import { attachmentUrl, fetchClassesAndSubjects, fetchMyStudents, fetchTeachersForActivity, type ActivityAttachment } from '../services/dailyActivitiesService'

type Mode = 'student' | 'batch' | 'history'
const isMode = (v: string | null): v is Mode => v === 'student' || v === 'batch' || v === 'history'

/**
 * No route guard (Q9) — the backend allows teachers (own students) and
 * coaching admins. In-page gate kept: only coaching_admin may delete an
 * uploaded attachment.
 */
export default function DailyActivitiesPage() {
  const [params] = useSearchParams()
  const { hasRole, can } = usePermission()
  const canDeleteAttachments = hasRole(ROLES.COACHING_ADMIN) || can(P.DAILY_ACTIVITIES_MANAGE)
  // Staff (not coaching_admin) with daily_activities.manage must pick a teacher to log on behalf of.
  const isStaff = can(P.DAILY_ACTIVITIES_MANAGE) && !hasRole(ROLES.COACHING_ADMIN)
  const [teacherId, setTeacherId] = useState<number | ''>('')

  const [mode, setMode] = useState<Mode>(() => (isMode(params.get('mode')) ? (params.get('mode') as Mode) : 'student'))
  const initialHistoryDate = (() => {
    const q = params.get('date')
    return q && !Number.isNaN(Date.parse(q)) ? q : ''
  })()
  const [date, setDate] = useState(todayISO)
  const [pendingDate, setPendingDate] = useState<string | null>(null)
  const [dirty, setDirty] = useState({ student: false, batch: false })
  const [preview, setPreview] = useState<ActivityAttachment | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  // For staff: students come scoped to the selected teacher. For teachers/admins: own students.
  const students = useAsync(
    () => isStaff
      ? (teacherId ? fetchMyStudents(teacherId).catch((e) => (console.error('Error loading students:', e), [])) : Promise.resolve([]))
      : fetchMyStudents().catch((e) => (console.error('Error loading students:', e), [])),
    [isStaff, teacherId],
  )
  const catalog = useAsync(() => fetchClassesAndSubjects().catch((e) => (console.error('Error loading classes/subjects:', e), { classes: [], subjects: [] })), [])
  const teachersList = useAsync(() => (isStaff ? fetchTeachersForActivity().catch((e) => (console.error('Error loading teachers:', e), [])) : Promise.resolve([])), [isStaff])

  // Bumped when staff changes teacher so the entry form resets.
  const [formResetKey, setFormResetKey] = useState(0)

  const handleTeacherChange = (next: number | '') => {
    if (next === teacherId) return
    setTeacherId(next)
    setFormResetKey((k) => k + 1)
  }

  useBeforeUnload(dirty.student || dirty.batch)
  const onStudentDirty = useCallback((d: boolean) => setDirty((s) => (s.student === d ? s : { ...s, student: d })), [])
  const onBatchDirty = useCallback((d: boolean) => setDirty((s) => (s.batch === d ? s : { ...s, batch: d })), [])

  // Changing the day reloads the per-student entries, so unsaved edits there would be lost.
  const requestDate = (next: string) => {
    if (next === date) return
    if (dirty.student) setPendingDate(next)
    else setDate(next)
  }

  const descriptions: Record<Mode, string> = {
    student: 'Log the lesson for one or more students. Saved entries for the chosen day appear here to edit.',
    batch: 'Log the same lesson for an entire class in one go.',
    history: 'Past entries: update homework status, add remarks and fix anything the admin sent back.',
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Daily Activities" description="Log what you taught so students and admins can follow along." className="mb-0" />

      <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
        <TabsList aria-label="How to log">
          <TabsTrigger value="student">
            <UserRound aria-hidden="true" />
            <span className="sm:hidden">Students</span>
            <span className="hidden sm:inline">Individual students</span>
          </TabsTrigger>
          <TabsTrigger value="batch">
            <Users aria-hidden="true" />
            <span className="sm:hidden">Class</span>
            <span className="hidden sm:inline">Whole class</span>
          </TabsTrigger>
          <TabsTrigger value="history">
            <History aria-hidden="true" /> History
          </TabsTrigger>
        </TabsList>
        <p className="m-0 -mt-1 text-sm text-muted-foreground">{descriptions[mode]}</p>

        {isStaff && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="staff-teacher-select" className="text-sm font-medium">
              Log on behalf of teacher <span className="text-destructive">*</span>
            </label>
            <NativeSelect
              id="staff-teacher-select"
              className="max-w-xs"
              value={teacherId}
              onChange={(e) => handleTeacherChange(e.target.value ? Number(e.target.value) : '')}
              disabled={teachersList.loading}
            >
              <option value="">{teachersList.loading ? 'Loading teachers…' : 'Select teacher'}</option>
              {(teachersList.data ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}

        {mode !== 'history' && <DateBar value={date} onChange={requestDate} note={mode === 'batch' ? 'applies to every student in the class' : 'applies to all entries below'} />}

        {/* forceMount keeps unsaved work when switching tabs. */}
        <TabsPrimitive.Content value="student" forceMount hidden={mode !== 'student'} className="outline-none">
          <StudentEntriesTab
            date={date}
            refreshKey={refreshKey}
            formResetKey={formResetKey}
            students={students.data ?? []}
            studentsLoading={students.loading}
            canDeleteAttachments={canDeleteAttachments}
            isStaff={isStaff}
            teacherId={isStaff ? teacherId : undefined}
            onPreview={setPreview}
            onDirtyChange={onStudentDirty}
          />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="batch" forceMount hidden={mode !== 'batch'} className="outline-none">
          <ClassTab
            date={date}
            classes={catalog.data?.classes ?? []}
            subjects={catalog.data?.subjects ?? []}
            loading={catalog.loading}
            teacherId={isStaff ? teacherId : undefined}
            onDirtyChange={onBatchDirty}
            onSaved={() => !dirty.student && setRefreshKey((k) => k + 1)}
          />
        </TabsPrimitive.Content>
        <TabsPrimitive.Content value="history" forceMount hidden={mode !== 'history'} className="outline-none">
          <HistoryTab
            active={mode === 'history'}
            initialDate={initialHistoryDate}
            onPreview={setPreview}
            onEdit={(d) => {
              requestDate(d)
              setMode('student')
            }}
          />
        </TabsPrimitive.Content>
      </Tabs>

      <ConfirmDialog
        open={pendingDate !== null}
        onOpenChange={(o) => !o && setPendingDate(null)}
        title="Discard unsaved changes?"
        description="You have entries that aren't saved. Switching the day reloads that day's entries."
        confirmLabel="Discard and switch"
        destructive
        onConfirm={() => {
          setDate(pendingDate!)
          setPendingDate(null)
        }}
      />

      <AttachmentPreviewModal attachment={preview} url={preview ? attachmentUrl(preview) : null} onHide={() => setPreview(null)} />
    </div>
  )
}
