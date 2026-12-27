import { ref, get, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import {
    db,
    DEFAULT_DEPARTMENT_ID,
    DEFAULT_DEPARTMENT_NAME,
    DEFAULT_DEPARTMENT_ICON
} from "./firebase-verwaltung.js";

/**
 * Erzeugt den öffentlichen Spiegel-Datensatz für clubDirectory/{clubId}/departments/{deptId}.
 * Bewusst OHNE members, damit die .validate-Regel greift und keine internen Daten leaken.
 */
export function buildDepartmentDirectoryEntry(deptId, data = {}, fallbackOrder = 0) {
    const id = String(data?.id || deptId || "").trim();
    const isDefault = id === DEFAULT_DEPARTMENT_ID || Boolean(data?.isDefault);
    const rawName = typeof data?.name === "string" ? data.name.trim() : "";
    const name = rawName || (isDefault ? DEFAULT_DEPARTMENT_NAME : id);
    const icon = String(data?.icon || DEFAULT_DEPARTMENT_ICON).trim() || DEFAULT_DEPARTMENT_ICON;
    const order = Number.isFinite(Number(data?.order)) ? Number(data.order) : fallbackOrder;

    return {
        id,
        name,
        icon,
        order,
        isDefault
    };
}

/**
 * Legt eine neue Sparte atomar unter clubs/ und clubDirectory/ an.
 */
export async function createDepartmentSynced(clubId, { id, name, icon, order = 0, isDefault = false }) {
    const cleanId = String(id || "").trim();
    const cleanName = String(name || "").trim();
    if (!clubId || !cleanId || !cleanName) {
        throw new Error("clubId, Sparten-ID und Name sind erforderlich.");
    }

    const nowIso = new Date().toISOString();
    const record = {
        id: cleanId,
        name: cleanName,
        icon: String(icon || DEFAULT_DEPARTMENT_ICON).trim() || DEFAULT_DEPARTMENT_ICON,
        order: Number.isFinite(Number(order)) ? Number(order) : 0,
        isDefault: cleanId === DEFAULT_DEPARTMENT_ID || Boolean(isDefault),
        createdAt: nowIso,
        updatedAt: nowIso
    };

    const dirEntry = buildDepartmentDirectoryEntry(cleanId, record, record.order);

    await update(ref(db), {
        [`clubs/${clubId}/departments/${cleanId}`]: record,
        [`clubDirectory/${clubId}/departments/${cleanId}`]: dirEntry
    });

    return record;
}

/**
 * Stellt die Standard-Sparte (z. B. "allgemein") sicher, falls sie noch nicht existiert.
 */
export async function ensureDefaultDepartmentSynced(clubId) {
    if (!clubId) return null;

    const clubDeptSnap = await get(ref(db, `clubs/${clubId}/departments/${DEFAULT_DEPARTMENT_ID}`));
    const dirDeptSnap = await get(ref(db, `clubDirectory/${clubId}/departments/${DEFAULT_DEPARTMENT_ID}`).catch(() => null));
    const updates = {};

    if (!clubDeptSnap.exists()) {
        const nowIso = new Date().toISOString();
        const defaultRecord = {
            id: DEFAULT_DEPARTMENT_ID,
            name: DEFAULT_DEPARTMENT_NAME,
            icon: DEFAULT_DEPARTMENT_ICON,
            order: 0,
            isDefault: true,
            createdAt: nowIso,
            updatedAt: nowIso
        };
        updates[`clubs/${clubId}/departments/${DEFAULT_DEPARTMENT_ID}`] = defaultRecord;
        updates[`clubDirectory/${clubId}/departments/${DEFAULT_DEPARTMENT_ID}`] =
            buildDepartmentDirectoryEntry(DEFAULT_DEPARTMENT_ID, defaultRecord, 0);
    } else if (!dirDeptSnap?.exists()) {
        const existing = clubDeptSnap.val() || {};
        updates[`clubDirectory/${clubId}/departments/${DEFAULT_DEPARTMENT_ID}`] =
            buildDepartmentDirectoryEntry(DEFAULT_DEPARTMENT_ID, existing, 0);
    }

    if (Object.keys(updates).length > 0) {
        await update(ref(db), updates);
    }

    return (await get(ref(db, `clubs/${clubId}/departments/${DEFAULT_DEPARTMENT_ID}`))).val();
}

/**
 * Aktualisiert Name, Icon oder Order einer Sparte in beiden Verzeichnissen.
 */
export async function updateDepartmentSynced(clubId, deptId, patch = {}) {
    const cleanDeptId = String(deptId || "").trim();
    if (!clubId || !cleanDeptId) {
        throw new Error("clubId und deptId sind erforderlich.");
    }

    const currentSnap = await get(ref(db, `clubs/${clubId}/departments/${cleanDeptId}`));
    const current = currentSnap.exists() ? (currentSnap.val() || {}) : {};
    const nowIso = new Date().toISOString();

    const nextName = patch.name !== undefined ? String(patch.name).trim() : String(current.name || cleanDeptId).trim();
    const nextIcon = patch.icon !== undefined
        ? (String(patch.icon).trim() || DEFAULT_DEPARTMENT_ICON)
        : (String(current.icon || DEFAULT_DEPARTMENT_ICON).trim() || DEFAULT_DEPARTMENT_ICON);
    const nextOrder = patch.order !== undefined && Number.isFinite(Number(patch.order))
        ? Number(patch.order)
        : (Number.isFinite(Number(current.order)) ? Number(current.order) : 0);

    const updates = {
        [`clubs/${clubId}/departments/${cleanDeptId}/id`]: cleanDeptId,
        [`clubs/${clubId}/departments/${cleanDeptId}/name`]: nextName,
        [`clubs/${clubId}/departments/${cleanDeptId}/icon`]: nextIcon,
        [`clubs/${clubId}/departments/${cleanDeptId}/order`]: nextOrder,
        [`clubs/${clubId}/departments/${cleanDeptId}/updatedAt`]: nowIso,

        [`clubDirectory/${clubId}/departments/${cleanDeptId}/id`]: cleanDeptId,
        [`clubDirectory/${clubId}/departments/${cleanDeptId}/name`]: nextName,
        [`clubDirectory/${clubId}/departments/${cleanDeptId}/icon`]: nextIcon,
        [`clubDirectory/${clubId}/departments/${cleanDeptId}/order`]: nextOrder,
        [`clubDirectory/${clubId}/departments/${cleanDeptId}/isDefault`]:
            cleanDeptId === DEFAULT_DEPARTMENT_ID || Boolean(current.isDefault)
    };

    await update(ref(db), updates);
}

/**
 * Speichert die neue Reihenfolge aller Sparten (z. B. nach Drag-and-Drop / Hoch-Runter).
 * Erwartet ein Array aus { id, name?, icon?, order? } oder Sparten-IDs.
 */
export async function reorderDepartmentsSynced(clubId, orderedDepartments = []) {
    if (!clubId || !Array.isArray(orderedDepartments)) return;

    const updates = {};
    const nowIso = new Date().toISOString();

    for (let i = 0; i < orderedDepartments.length; i++) {
        const item = orderedDepartments[i];
        const deptId = typeof item === "string" ? item : item?.id;
        if (!deptId) continue;

        const snap = await get(ref(db, `clubs/${clubId}/departments/${deptId}`));
        const existing = snap.exists() ? (snap.val() || {}) : (typeof item === "object" ? item : {});

        updates[`clubs/${clubId}/departments/${deptId}/order`] = i;
        updates[`clubs/${clubId}/departments/${deptId}/updatedAt`] = nowIso;

        updates[`clubDirectory/${clubId}/departments/${deptId}`] = buildDepartmentDirectoryEntry(
            deptId,
            { ...existing, id: deptId, order: i },
            i
        );
    }

    if (Object.keys(updates).length > 0) {
        await update(ref(db), updates);
    }
}

/**
 * Löscht eine Sparte (außer der Standard-Sparte) aus clubs/ und clubDirectory/.
 */
export async function deleteDepartmentSynced(clubId, deptId) {
    const cleanDeptId = String(deptId || "").trim();
    if (!clubId || !cleanDeptId) {
        throw new Error("clubId und deptId sind erforderlich.");
    }
    if (cleanDeptId === DEFAULT_DEPARTMENT_ID) {
        throw new Error("Die Standard-Sparte kann nicht gelöscht werden.");
    }

    await update(ref(db), {
        [`clubs/${clubId}/departments/${cleanDeptId}`]: null,
        [`clubDirectory/${clubId}/departments/${cleanDeptId}`]: null
    });
}

/**
 * Einmalige Migration für bestehende Vereine:
 * Spiegelt alle vorhandenen Sparten aus clubs/{clubId}/departments (ohne members)
 * nach clubDirectory/{clubId}/departments.
 */
export async function migrateClubDepartmentsToDirectory(clubId) {
    if (!clubId) throw new Error("clubId ist erforderlich.");

    const snap = await get(ref(db, `clubs/${clubId}/departments`));
    if (!snap.exists()) return 0;

    const rawDepts = snap.val() || {};
    const updates = {};
    let count = 0;

    Object.entries(rawDepts).forEach(([deptId, deptData], idx) => {
        if (!deptData || typeof deptData !== "object") return;
        updates[`clubDirectory/${clubId}/departments/${deptId}`] =
            buildDepartmentDirectoryEntry(deptId, deptData, idx);
        count++;
    });

    if (count > 0) {
        await update(ref(db), updates);
    }
    return count;
}
