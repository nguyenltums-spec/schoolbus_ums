import { CheckinRecord, Route, SessionType, Student } from '../types';
import {
  getSessionTransfer,
  isTransferredInAcceptedForSession,
} from './transferHelpers';

export function formatShortBusLabel(route: Route): string {
  const codeMatch = route.code?.match(/(\d+)/);
  if (codeMatch) {
    return `Xe ${Number(codeMatch[1])}`;
  }
  const nameMatch = route.name?.match(/(\d+)/);
  if (nameMatch) {
    return `Xe ${Number(nameMatch[1])}`;
  }
  return route.code || route.name || 'Xe';
}

export function formatPaddedBusLabel(route: Route): string {
  const codeMatch = route.code?.match(/(\d+)/);
  if (codeMatch) {
    return `Xe ${String(Number(codeMatch[1])).padStart(2, '0')}`;
  }
  const nameMatch = route.name?.match(/(\d+)/);
  if (nameMatch) {
    return `Xe ${String(Number(nameMatch[1])).padStart(2, '0')}`;
  }
  return route.code || route.name || 'Xe';
}

export function formatDisplayDateDDMMYYYY(isoDate?: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDriverDropoffCompleteZalo(route: Route): string {
  return `${formatPaddedBusLabel(route)} đã trả xong học sinh`;
}

export function formatSupervisorZaloSummary(
  isoDate: string | undefined,
  sessionType: SessionType,
  totalStudents: number,
  busProgress?: {
    lockedRoutes: number;
    totalRoutes: number;
  }
): string {
  const displayDate = formatDisplayDateDDMMYYYY(isoDate);
  const baseText =
    sessionType === 'morning'
      ? `Ngày ${displayDate} nhà trường nhận đủ ${totalStudents} học sinh như các xe đã báo`
      : `Ngày ${displayDate} nhà trường bàn giao ${totalStudents} học sinh như các xe đã báo`;

  if (busProgress) {
    return `${baseText} (${busProgress.lockedRoutes}/${busProgress.totalRoutes} xe)`;
  }
  return baseText;
}

export async function copyTextReliable(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export interface RouteZaloMessageOptions {
  route: Route;
  routes?: Route[];
  students: Student[];
  records: Record<string, CheckinRecord>;
  sessionType: SessionType;
  includeStudentNames?: boolean;
}

export function formatRouteZaloSummary({
  route,
  routes = [],
  students,
  records,
  sessionType,
  includeStudentNames = false,
}: RouteZaloMessageOptions): string {
  const busLabel = formatShortBusLabel(route);
  const routeMap = new Map<string, Route>(routes.map((r) => [r.id, r]));
  const getLowerBusName = (routeId?: string): string => {
    if (!routeId) return 'xe khác';
    const target = routeMap.get(routeId);
    return target ? formatShortBusLabel(target).toLowerCase() : 'xe khác';
  };

  const routeStudents = students.filter((s) => s.routeId === route.id);
  const totalNative = routeStudents.length;

  if (totalNative === 0) {
    return `${busLabel}: Chưa có học sinh trong danh sách`;
  }

  const absentEntries: Array<{ stt: number; student: Student; reason?: string }> = [];
  const outgoingByTarget = new Map<string, Array<{ stt: number; student: Student }>>();
  let outgoingTotal = 0;

  routeStudents.forEach((student, idx) => {
    const stt = idx + 1;
    const rec = records[student.id];
    const transfer = getSessionTransfer(rec, sessionType);
    const isTransferredOut = Boolean(
      transfer &&
        transfer.fromRouteId === route.id &&
        transfer.toRouteId &&
        (transfer.status === 'accepted' || transfer.status === 'pending_accept')
    );

    if (isTransferredOut && transfer) {
      outgoingTotal += 1;
      const list = outgoingByTarget.get(transfer.toRouteId) || [];
      list.push({ stt, student });
      outgoingByTarget.set(transfer.toRouteId, list);
      return;
    }

    const isAbsent =
      sessionType === 'morning'
        ? rec?.morningPickupStatus === 'absent'
        : rec?.afternoonBoardStatus === 'absent';

    if (isAbsent) {
      absentEntries.push({
        stt,
        student,
        reason: rec?.parentExcusedReason,
      });
    }
  });

  const incomingBySource = new Map<string, Student[]>();
  let incomingTotal = 0;

  students.forEach((s) => {
    if (s.routeId === route.id) return;
    if (!isTransferredInAcceptedForSession(records[s.id], route.id, sessionType)) return;
    const transfer = getSessionTransfer(records[s.id], sessionType);
    const fromId = transfer?.fromRouteId || s.routeId || 'unknown';
    incomingTotal += 1;
    const list = incomingBySource.get(fromId) || [];
    list.push(s);
    incomingBySource.set(fromId, list);
  });

  const actualNativeRiding = Math.max(0, totalNative - absentEntries.length - outgoingTotal);

  const verb = sessionType === 'morning' ? 'Đi' : 'Về';
  const absentSuffix = sessionType === 'morning' ? 'ko đi' : 'không về';

  let text = `${busLabel}: ${verb} ${actualNativeRiding}/${totalNative}`;

  const detailSegments: string[] = [];

  if (outgoingByTarget.size > 0) {
    outgoingByTarget.forEach((entries, targetRouteId) => {
      const targetBus = getLowerBusName(targetRouteId);
      if (includeStudentNames) {
        const listText = entries.map((e) => `${e.stt} (${e.student.name})`).join(', ');
        detailSegments.push(`số ${listText} đi nhờ ${targetBus}`);
      } else {
        const nums = entries.map((e) => e.stt).join(',');
        detailSegments.push(`số ${nums} đi nhờ ${targetBus}`);
      }
    });
  }

  if (absentEntries.length > 0) {
    if (includeStudentNames) {
      const listText = absentEntries
        .map(
          (e) =>
            `${e.stt} (${e.student.name}${e.reason ? ` - ${e.reason}` : ''})`
        )
        .join(', ');
      detailSegments.push(`số ${listText} ${absentSuffix}`);
    } else {
      const nums = absentEntries.map((e) => e.stt).join(',');
      detailSegments.push(`số ${nums} ${absentSuffix}`);
    }
  }

  if (detailSegments.length > 0) {
    if (outgoingByTarget.size > 0) {
      text += `, ${detailSegments.join(', ')}`;
    } else {
      text += ` ${detailSegments.join(', ')}`;
    }
  } else if (incomingTotal === 0) {
    text += ' (đủ)';
  }

  if (incomingBySource.size > 0) {
    const incomingParts: string[] = [];
    incomingBySource.forEach((list, sourceRouteId) => {
      const sourceBus = getLowerBusName(sourceRouteId);
      if (includeStudentNames) {
        const names = list.map((s) => s.name).join(', ');
        incomingParts.push(`+ ${list.length} hs ${sourceBus} (${names})`);
      } else {
        incomingParts.push(`+ ${list.length} hs ${sourceBus}`);
      }
    });
    text += ` ${incomingParts.join(' ')}`;
  }

  return text;
}
