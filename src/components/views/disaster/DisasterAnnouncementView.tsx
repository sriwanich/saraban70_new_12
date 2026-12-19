import React, { useState, useEffect, useMemo } from 'react';
import { 
  ShieldAlert, Plus, Search, Filter, Printer, FileText, 
  Eye, Edit, Trash2, Share2, QrCode, Copy, Check, FileCheck, 
  Download, ExternalLink, RefreshCw, AlertCircle, ArrowLeft,
  Calendar, MapPin, CheckCircle2, ChevronRight, Sparkles
} from 'lucide-react';
import { 
  DisasterAnnouncement, 
  AnnouncementType, 
  DisasterStatus, 
  RAYONG_DISTRICTS, 
  DISASTER_TYPES, 
  ANNOUNCEMENT_TYPE_METADATA 
} from '../../../types/disasterAnnouncement';
import DisasterAnnouncementPaper from './DisasterAnnouncementPaper';
import DisasterAnnouncementEditor from './DisasterAnnouncementEditor';
import { useConfirm } from '../../../context/ConfirmContext';
import { formatNumeral, toThaiNumerals } from '../../../utils/thaiNumeralUtils';

interface DisasterAnnouncementViewProps {
  user: any;
  prefillFromIncident?: any;
  onClearPrefill?: () => void;
}

export const DisasterAnnouncementView: React.FC<DisasterAnnouncementViewProps> = ({
  user,
  prefillFromIncident,
  onClearPrefill
}) => {
  const { confirm } = useConfirm();
  const [announcements, setAnnouncements] = useState<DisasterAnnouncement[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'list' | 'editor' | 'preview'>('list');
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<DisasterAnnouncement | null>(null);
  const [editingAnnouncement, setEditingAnnouncement] = useState<Partial<DisasterAnnouncement> | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [disasterFilter, setDisasterFilter] = useState<string>('all');
  const [amphoeFilter, setAmphoeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [actionError, setActionError] = useState<string | null>(null);

  const fetchAnnouncements = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/disaster-announcements');
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setAnnouncements(json.data);
      }
    } catch (err) {
      console.error('Failed to fetch disaster announcements:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAnnouncements();
  }, []);

  // Handle prefill incoming from UrgentIncidentReportView
  useEffect(() => {
    if (prefillFromIncident) {
      const incident = prefillFromIncident;
      const incidentType = (incident.incidentTypes && incident.incidentTypes.length > 0)
        ? incident.incidentTypes[0]
        : (incident.incidentTypeOther || 'อุทกภัย');

      const matchedAmphoe = RAYONG_DISTRICTS.find(d => 
        incident.amphoe?.includes(d.name) || incident.location?.includes(d.name)
      )?.name || incident.amphoe || 'เมืองระยอง';

      const prefilled: Partial<DisasterAnnouncement> = {
        urgentIncidentId: incident.id,
        disasterType: incidentType,
        incidentCause: incident.incidentAppearance || incident.location || 'ฝนตกหนักต่อเนื่องทำให้น้ำท่วมฉับพลัน',
        incidentStartDate: incident.startDate || '๒๕ กันยายน ๒๕๖๙',
        incidentStartTime: incident.startTime || '๐๗.๐๐ น.',
        affectedAreas: [{
          amphoe: matchedAmphoe,
          tambonsCount: incident.tambon ? '๑' : '',
          tambonsList: incident.tambon || '',
          mubansCount: incident.muban ? '๑' : '',
          mubansDetail: incident.muban ? `(หมู่บ้าน/ชุมชน ${incident.muban})` : '',
          incidentDateText: incident.startDate ? `เมื่อวันที่ ${incident.startDate}` : '',
          statusText: 'ภัยยังไม่สิ้นสุด'
        }],
        title: `เขตพื้นที่ประสบสาธารณภัย (${incidentType}) ในพื้นที่อำเภอ${matchedAmphoe}`,
        announcementType: 'disaster_area'
      };

      setEditingAnnouncement(prefilled);
      setViewMode('editor');

      if (onClearPrefill) onClearPrefill();
    }
  }, [prefillFromIncident]);

  const handleCreateNew = () => {
    setEditingAnnouncement(null);
    setViewMode('editor');
  };

  const handleEdit = (ann: DisasterAnnouncement) => {
    setEditingAnnouncement(ann);
    setViewMode('editor');
  };

  const handlePreview = (ann: DisasterAnnouncement) => {
    setSelectedAnnouncement(ann);
    setViewMode('preview');
  };

  const handleDelete = async (ann: DisasterAnnouncement) => {
    const isConfirmed = await confirm({
      title: 'ยืนยันการลบประกาศ',
      message: `คุณต้องการลบ "${ann.title}" ออกจากระบบใช่หรือไม่? การกระทำนี้ไม่สามารถย้อนกลับได้`,
      confirmText: 'ลบประกาศ',
      type: 'delete'
    });

    if (!isConfirmed) return;

    try {
      const res = await fetch(`/api/disaster-announcements/${ann.id}`, {
        method: 'DELETE'
      });
      const json = await res.json();
      if (json.success) {
        setAnnouncements(prev => prev.filter(a => a.id !== ann.id));
      } else {
        setActionError('ไม่สามารถลบประกาศได้: ' + (json.error || 'โปรดลองใหม่อีกครั้ง'));
        setTimeout(() => setActionError(null), 5000);
      }
    } catch (e: any) {
      setActionError('เกิดข้อผิดพลาดในการลบ: ' + e.message);
      setTimeout(() => setActionError(null), 5000);
    }
  };

  const handleSave = async (saved: DisasterAnnouncement) => {
    const isNew = !announcements.some(a => a.id === saved.id);
    const method = isNew ? 'POST' : 'PUT';
    const url = isNew ? '/api/disaster-announcements' : `/api/disaster-announcements/${saved.id}`;

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(saved)
    });

    const json = await res.json();
    if (!json.success) {
      throw new Error(json.error || 'ไม่สามารถบันทึกประกาศได้');
    }

    await fetchAnnouncements();
    setViewMode('list');
  };

  // Filtered List
  const filteredList = useMemo(() => {
    return announcements.filter(item => {
      // Search
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = item.title?.toLowerCase().includes(q);
        const matchType = item.disasterType?.toLowerCase().includes(q);
        const matchCause = item.incidentCause?.toLowerCase().includes(q);
        const matchArea = item.affectedAreas?.some(a => a.amphoe?.toLowerCase().includes(q));
        if (!matchTitle && !matchType && !matchCause && !matchArea) return false;
      }

      // Type
      if (typeFilter !== 'all' && item.announcementType !== typeFilter) return false;

      // Disaster
      if (disasterFilter !== 'all' && item.disasterType !== disasterFilter) return false;

      // Amphoe
      if (amphoeFilter !== 'all') {
        const hasAmphoe = item.affectedAreas?.some(a => a.amphoe === amphoeFilter);
        if (!hasAmphoe) return false;
      }

      // Status
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;

      return true;
    });
  }, [announcements, searchQuery, typeFilter, disasterFilter, amphoeFilter, statusFilter]);

  // Statistics
  const stats = useMemo(() => {
    return {
      total: announcements.length,
      disasterArea: announcements.filter(a => a.announcementType === 'disaster_area').length,
      emergencyAssistance: announcements.filter(a => a.announcementType === 'emergency_assistance').length,
      terminated: announcements.filter(a => a.announcementType === 'termination' || a.status === 'terminated').length
    };
  }, [announcements]);

  if (viewMode === 'editor') {
    return (
      <DisasterAnnouncementEditor
        initialData={editingAnnouncement}
        onSave={handleSave}
        onCancel={() => setViewMode('list')}
        currentUser={user}
      />
    );
  }

  if (viewMode === 'preview' && selectedAnnouncement) {
    return (
      <div className="flex flex-col gap-4">
        <div className="no-print flex items-center justify-between bg-[var(--bg-card)] border border-[var(--border-light)] p-3.5 rounded-[10px]">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className="flex items-center gap-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-semibold px-3 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>กลับหน้ารายการประกาศ</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleEdit(selectedAnnouncement)}
              className="px-3 py-1.5 bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] text-xs font-medium rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Edit className="w-3.5 h-3.5" />
              <span>แก้ไขร่างนี้</span>
            </button>
          </div>
        </div>

        <DisasterAnnouncementPaper data={selectedAnnouncement} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {actionError && (
        <div className="px-4 py-2.5 rounded-[10px] bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-medium flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button type="button" onClick={() => setActionError(null)} className="text-xs font-semibold hover:underline cursor-pointer">
            ปิด
          </button>
        </div>
      )}

      {/* Top Banner & Header */}
      <div className="rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] p-5 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-md bg-[var(--bg-secondary)] text-[var(--text-secondary)] border border-[var(--border-light)] text-[11px] font-semibold">
              <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
              <span>กองอำนวยการป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-primary)]">
              ระบบประกาศเขตพื้นที่ประสบสาธารณภัย & เขตให้ความช่วยเหลือ
            </h1>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
              ออกประกาศเขตพื้นที่ประสบสาธารณภัย (ทุกภัย) ตาม พ.ร.บ. ปภ. ๒๕๕๐, ประกาศเขตการให้ความช่วยเหลือฯ ตามระเบียบ กค. ๒๕๖๒ และประกาศยุติสถานการณ์ภัย จัดพิมพ์ตามรูปแบบหนังสือราชการต้นฉบับ ๑๐๐%
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <a
              href="/?portal=disaster_announcement"
              target="_blank"
              rel="noreferrer"
              className="px-3.5 py-2 bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-light)] text-xs font-semibold rounded-lg flex items-center gap-2 transition-colors"
            >
              <ExternalLink className="w-4 h-4 text-[var(--text-secondary)]" />
              <span>หน้าพอร์ทัลสาธารณะ</span>
            </a>

            <button
              type="button"
              onClick={handleCreateNew}
              className="px-4 py-2 bg-[var(--primary-color)] text-[var(--primary-foreground)] hover:opacity-90 text-xs font-semibold rounded-lg flex items-center gap-2 transition-opacity cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>ออกประกาศฉบับใหม่</span>
            </button>
          </div>
        </div>
      </div>

      {/* KPI Stats Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[var(--bg-card)] border border-[var(--border-light)] p-4 rounded-[10px]">
          <div className="text-[var(--text-muted)] text-xs font-medium mb-1">ประกาศทั้งหมด</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">{stats.total}</div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">รวมทุกประเภทภัยใน จ.ระยอง</div>
        </div>

        <div className="bg-[var(--bg-card)] border border-[var(--border-light)] p-4 rounded-[10px]">
          <div className="text-rose-600 dark:text-rose-400 text-xs font-medium mb-1">เขตประสบสาธารณภัย</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">{stats.disasterArea}</div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">ตาม พ.ร.บ. ปภ. ๒๕๕๐</div>
        </div>

        <div className="bg-[var(--bg-card)] border border-[var(--border-light)] p-4 rounded-[10px]">
          <div className="text-amber-600 dark:text-amber-400 text-xs font-medium mb-1">เขตให้ความช่วยเหลือฯ</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">{stats.emergencyAssistance}</div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">ระเบียบ กค. ๒๕๖๒ (ไม่เกิน ๓ ด.)</div>
        </div>

        <div className="bg-[var(--bg-card)] border border-[var(--border-light)] p-4 rounded-[10px]">
          <div className="text-emerald-600 dark:text-emerald-400 text-xs font-medium mb-1">ยุติสถานการณ์แล้ว</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">{stats.terminated}</div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">เข้าสู่ภาวะปกติ</div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] p-4 rounded-[10px] flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Search Box */}
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาชื่อประกาศ, ประเภทภัย, อำเภอ, สาเหตุ..."
              className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-medium)]"
            />
          </div>

          {/* Type Filter */}
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="text-xs py-2 px-3 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-primary)] outline-none"
          >
            <option value="all">ทุกประเภทประกาศ</option>
            <option value="disaster_area">เขตพื้นที่ประสบสาธารณภัย</option>
            <option value="emergency_assistance">เขตการให้ความช่วยเหลือฯ</option>
            <option value="termination">ประกาศยุติสถานการณ์</option>
            <option value="extension">ประกาศขยายระยะเวลา</option>
            <option value="amendment">ประกาศแก้ไขเพิ่มเติม</option>
          </select>

          {/* Disaster Type Filter */}
          <select
            value={disasterFilter}
            onChange={(e) => setDisasterFilter(e.target.value)}
            className="text-xs py-2 px-3 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-primary)] outline-none"
          >
            <option value="all">ทุกประเภทภัยพิบัติ</option>
            {DISASTER_TYPES.map(dt => (
              <option key={dt} value={dt}>{dt}</option>
            ))}
          </select>

          {/* Amphoe Filter */}
          <select
            value={amphoeFilter}
            onChange={(e) => setAmphoeFilter(e.target.value)}
            className="text-xs py-2 px-3 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-primary)] outline-none"
          >
            <option value="all">ทุกอำเภอในระยอง</option>
            {RAYONG_DISTRICTS.map(d => (
              <option key={d.name} value={d.name}>อำเภอ{d.name}</option>
            ))}
          </select>

          <button
            type="button"
            onClick={fetchAnnouncements}
            className="p-2 bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg transition-colors cursor-pointer"
            title="รีเฟรชข้อมูล"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Announcements List Cards */}
      {loading ? (
        <div className="py-20 text-center flex flex-col items-center justify-center gap-3 bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)]">
          <RefreshCw className="w-6 h-6 animate-spin text-[var(--text-primary)]" />
          <span className="text-xs text-[var(--text-muted)] font-medium">กำลังโหลดประกาศเขตสาธารณภัย...</span>
        </div>
      ) : filteredList.length === 0 ? (
        <div className="py-20 text-center bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)] p-8">
          <ShieldAlert className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-3 opacity-50" />
          <h3 className="text-base font-bold text-[var(--text-primary)] mb-1">
            ไม่พบประกาศตามเงื่อนไขที่ค้นหา
          </h3>
          <p className="text-xs text-[var(--text-muted)] mb-4">
            ลองปรับเปลี่ยนคำค้นหา หรือออกประกาศเขตพื้นที่ประสบภัยฉบับใหม่
          </p>
          <button
            type="button"
            onClick={handleCreateNew}
            className="px-4 py-2 bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-opacity"
          >
            <Plus className="w-4 h-4" />
            ออกประกาศใหม่
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5">
          {filteredList.map((ann) => {
            const meta = ANNOUNCEMENT_TYPE_METADATA[ann.announcementType] || ANNOUNCEMENT_TYPE_METADATA.disaster_area;
            const amphoeSummary = ann.affectedAreas && ann.affectedAreas.length > 0 
              ? ann.affectedAreas.map(a => `อำเภอ${a.amphoe}`).join(', ') 
              : 'จังหวัดระยอง';

            return (
              <div
                key={ann.id}
                className="bg-[var(--bg-card)] border border-[var(--border-light)] hover:border-[var(--border-medium)] p-5 rounded-[10px] transition-colors flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${meta.badgeBg}`}>
                      {meta.label}
                    </span>
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-secondary)]">
                      {ann.disasterType}
                    </span>
                    {ann.status === 'terminated' && (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                        ยุติสถานการณ์แล้ว
                      </span>
                    )}
                    {ann.status === 'active' && (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--bg-secondary)] text-[var(--text-primary)] border border-[var(--border-light)]">
                        มีผลบังคับใช้
                      </span>
                    )}
                    <span className="text-[11px] text-[var(--text-muted)]">
                      ประกาศ ณ วันที่ {ann.announcementDay} {ann.announcementMonth} {ann.announcementYear}
                    </span>
                  </div>

                  <h3 className="text-sm font-bold text-[var(--text-primary)] line-clamp-1">
                    {ann.title}
                  </h3>

                  <p className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
                    {ann.incidentCause}
                  </p>

                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--text-muted)]">
                    <span className="flex items-center gap-1 text-[var(--text-secondary)]">
                      <MapPin className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                      พื้นที่: {amphoeSummary}
                    </span>
                    {ann.signerName && (
                      <span className="flex items-center gap-1">
                        ผู้ลงนาม: {ann.signerName} ({ann.signerPosition})
                      </span>
                    )}
                    {ann.signedPdfUrl && (
                      <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                        <FileCheck className="w-3.5 h-3.5" />
                        มีไฟล์ PDF ลงนามแล้ว
                      </span>
                    )}
                  </div>
                </div>

                {/* Card Actions */}
                <div className="flex items-center gap-2 self-end md:self-center shrink-0">
                  {ann.signedPdfUrl && (
                    <a
                      href={ann.signedPdfUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="p-2 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 rounded-lg transition-colors"
                      title="ดูไฟล์ PDF ลงนามจริง"
                    >
                      <Download className="w-4 h-4" />
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => handlePreview(ann)}
                    className="px-3 py-2 bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Eye className="w-4 h-4" />
                    <span>ตัวอย่าง A4</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleEdit(ann)}
                    className="p-2 hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent hover:border-[var(--border-light)] rounded-lg transition-colors cursor-pointer"
                    title="แก้ไขประกาศ"
                  >
                    <Edit className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDelete(ann)}
                    className="p-2 hover:bg-rose-500/10 text-rose-500 rounded-lg transition-colors cursor-pointer"
                    title="ลบประกาศ"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default DisasterAnnouncementView;
