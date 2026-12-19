import React, { useState, useEffect, useMemo } from 'react';
import { 
  ShieldAlert, Search, Filter, Printer, Download, Share2, 
  Copy, Check, QrCode, ExternalLink, ArrowLeft, RefreshCw, 
  MapPin, Calendar, FileText, FileCheck, CheckCircle2, ChevronRight
} from 'lucide-react';
import { 
  DisasterAnnouncement, 
  RAYONG_DISTRICTS, 
  DISASTER_TYPES, 
  ANNOUNCEMENT_TYPE_METADATA 
} from '../../../types/disasterAnnouncement';
import DisasterAnnouncementPaper from './DisasterAnnouncementPaper';

export const PublicDisasterAnnouncementPortal: React.FC = () => {
  const [announcements, setAnnouncements] = useState<DisasterAnnouncement[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [disasterFilter, setDisasterFilter] = useState('all');
  const [amphoeFilter, setAmphoeFilter] = useState('all');

  const [copiedLink, setCopiedLink] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);

  // Check URL query params for initial announcement ID
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const idParam = sp.get('id');
      if (idParam) {
        setSelectedId(idParam);
      }
    }
  }, []);

  const fetchPublicAnnouncements = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/disaster-announcements');
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setAnnouncements(json.data);
      }
    } catch (e) {
      console.error('Failed to fetch public announcements:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPublicAnnouncements();
  }, []);

  const [visitorCount, setVisitorCount] = useState<number>(14285);

  useEffect(() => {
    fetch('/api/visitors')
      .then(res => res.json())
      .then(json => {
        if (json.success && json.count) {
          setVisitorCount(json.count);
        }
      })
      .catch(err => console.error('Failed to fetch visitor count:', err));
  }, []);

  const selectedAnnouncement = useMemo(() => {
    if (!selectedId) return null;
    return announcements.find(a => a.id === selectedId) || null;
  }, [announcements, selectedId]);

  const filteredAnnouncements = useMemo(() => {
    return announcements.filter(item => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const mTitle = item.title?.toLowerCase().includes(q);
        const mType = item.disasterType?.toLowerCase().includes(q);
        const mCause = item.incidentCause?.toLowerCase().includes(q);
        const mArea = item.affectedAreas?.some(a => a.amphoe?.toLowerCase().includes(q));
        if (!mTitle && !mType && !mCause && !mArea) return false;
      }

      if (typeFilter !== 'all' && item.announcementType !== typeFilter) return false;
      if (disasterFilter !== 'all' && item.disasterType !== disasterFilter) return false;
      if (amphoeFilter !== 'all') {
        const hasAmphoe = item.affectedAreas?.some(a => a.amphoe === amphoeFilter);
        if (!hasAmphoe) return false;
      }

      return true;
    });
  }, [announcements, searchQuery, typeFilter, disasterFilter, amphoeFilter]);

  const currentUrl = typeof window !== 'undefined' 
    ? (selectedId ? `${window.location.origin}/?portal=disaster_announcement&id=${selectedId}` : window.location.href) 
    : '';

  const handleCopyLink = () => {
    navigator.clipboard.writeText(currentUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const lineShareUrl = `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(currentUrl)}&text=${encodeURIComponent(selectedAnnouncement ? `ประกาศเขตพื้นที่ประสบภัยพิบัติ: ${selectedAnnouncement.title}` : 'ประกาศเขตพื้นที่ประสบภัยพิบัติ จังหวัดระยอง')}`;
  const facebookShareUrl = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(currentUrl)}`;

  return (
    <div className="min-h-screen bg-[var(--bg-base)] text-[var(--text-primary)] font-sans">
      {/* Official Government Header Bar */}
      <header className="no-print bg-[var(--bg-card)] border-b border-[var(--border-light)] sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-col md:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-3 w-full md:w-auto justify-between md:justify-start">
            <div className="flex items-center gap-3">
              <img src="/ddpm-logo.svg" alt="DDPM Rayong" className="w-10 h-10 object-contain shrink-0" />
              <div>
                <div className="text-[11px] sm:text-xs font-semibold text-[var(--text-secondary)]">
                  กองอำนวยการป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง
                </div>
                <div className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                  ระบบประกาศเขตพื้นที่ประสบสาธารณภัย (Public Portal)
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 w-full md:w-auto overflow-x-auto pb-1 md:pb-0">
            {selectedAnnouncement && (
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="px-3 py-1.5 bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] text-xs font-medium rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>หน้าหลัก</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleCopyLink}
              className="px-2.5 py-1.5 bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] text-[11px] sm:text-xs font-medium rounded-lg flex items-center gap-1 transition-colors cursor-pointer"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedLink ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowQrModal(true)}
              className="px-2.5 py-1.5 bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] text-[11px] sm:text-xs font-medium rounded-lg flex items-center gap-1 transition-colors cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>QR Code</span>
            </button>

            <a
              href={lineShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1.5 bg-[#06C755] hover:bg-[#05b34c] text-white text-[11px] sm:text-xs font-bold rounded-lg flex items-center gap-1 transition-colors"
            >
              LINE
            </a>

            <a
              href={facebookShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1.5 bg-[#1877F2] hover:bg-[#166fe5] text-white text-[11px] sm:text-xs font-bold rounded-lg flex items-center gap-1 transition-colors"
            >
              FB
            </a>

            <a
              href="/"
              className="px-3 py-1.5 bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] text-[11px] sm:text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-opacity"
            >
              <span>ระบบ EDMS</span>
            </a>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-6xl mx-auto px-4 py-8">
        {selectedAnnouncement ? (
          /* Single Announcement Document View */
          <div className="flex flex-col items-center gap-6">
            <div className="no-print w-full max-w-[210mm] flex items-center justify-between bg-[var(--bg-card)] border border-[var(--border-light)] p-3.5 rounded-[10px]">
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="text-xs font-semibold text-[var(--text-primary)] hover:underline flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                กลับไปหน้ารายการประกาศทั้งหมด
              </button>

              <div className="flex items-center gap-2">
                {selectedAnnouncement.signedPdfUrl && (
                  <a
                    href={selectedAnnouncement.signedPdfUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3.5 py-1.5 bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>ดาวน์โหลดฉบับลงนามจริง (PDF)</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-1.5 bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-opacity cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>พิมพ์เอกสาร A4</span>
                </button>
              </div>
            </div>

            {/* Official Document A4 Paper */}
            <DisasterAnnouncementPaper data={selectedAnnouncement} readOnly={false} />
          </div>
        ) : (
          /* Public Portal Announcements List & Filters */
          <div className="flex flex-col gap-6">
            {/* Hero Section */}
            <div className="rounded-[10px] bg-[var(--bg-card)] p-6 sm:p-8 border border-[var(--border-light)]">
              <div className="max-w-3xl space-y-3">
                <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-md bg-[var(--bg-secondary)] text-[var(--text-secondary)] border border-[var(--border-light)] text-[11px] font-semibold">
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                  <span>สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง</span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
                  ประกาศเขตพื้นที่ประสบสาธารณภัย & เขตให้ความช่วยเหลือ จังหวัดระยอง
                </h1>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                  ศูนย์รวมประกาศเขตพื้นที่ประสบสาธารณภัย (อุทกภัย วาตภัย ภัยแล้ง อัคคีภัย ฯลฯ) ประกาศเขตการให้ความช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉิน และประกาศยุติสถานการณ์ภัย เพื่อความโปร่งใสและตรวจสอบได้ของพี่น้องประชาชน
                </p>
              </div>
            </div>

            {/* Search and Filters */}
            <div className="bg-[var(--bg-card)] border border-[var(--border-light)] p-4 rounded-[10px] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-center">
              <div className="relative lg:col-span-2">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ค้นหาชื่อประกาศ, อำเภอ, ชนิดภัยพิบัติ..."
                  className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-medium)]"
                />
              </div>

              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="text-xs py-2 px-3 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-primary)] w-full outline-none"
              >
                <option value="all">ทุกประเภทประกาศ</option>
                <option value="disaster_area">ประกาศเขตพื้นที่ประสบภัย</option>
                <option value="emergency_assistance">ประกาศเขตให้ความช่วยเหลือ</option>
                <option value="termination">ประกาศยุติสถานการณ์ภัย</option>
              </select>

              <select
                value={disasterFilter}
                onChange={(e) => setDisasterFilter(e.target.value)}
                className="text-xs py-2 px-3 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-primary)] w-full outline-none"
              >
                <option value="all">ทุกประเภทภัย</option>
                {DISASTER_TYPES.map(dt => (
                  <option key={dt} value={dt}>{dt}</option>
                ))}
              </select>

              <div className="flex items-center gap-2">
                <select
                  value={amphoeFilter}
                  onChange={(e) => setAmphoeFilter(e.target.value)}
                  className="text-xs py-2 px-3 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-primary)] flex-1 outline-none"
                >
                  <option value="all">ทุกอำเภอในระยอง</option>
                  {RAYONG_DISTRICTS.map(d => (
                    <option key={d.name} value={d.name}>อำเภอ{d.name}</option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={fetchPublicAnnouncements}
                  className="p-2 bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg transition-colors text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex-shrink-0 cursor-pointer"
                  title="รีเฟรชข้อมูล"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* List of Announcements */}
            {loading ? (
              <div className="py-24 text-center flex flex-col items-center justify-center gap-3 bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)]">
                <RefreshCw className="w-6 h-6 animate-spin text-[var(--text-primary)]" />
                <span className="text-xs text-[var(--text-muted)] font-medium">กำลังโหลดข้อมูลประกาศสาธารณะ...</span>
              </div>
            ) : filteredAnnouncements.length === 0 ? (
              <div className="py-24 text-center bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)] p-8">
                <ShieldAlert className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-3 opacity-50" />
                <h3 className="text-sm font-bold text-[var(--text-primary)] mb-1">
                  ไม่พบประกาศตามเงื่อนไขที่เลือก
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  โปรดลองเปลี่ยนตัวกรองอำเภอ หรือประเภทภัยพิบัติ
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredAnnouncements.map((ann) => {
                  const meta = ANNOUNCEMENT_TYPE_METADATA[ann.announcementType] || ANNOUNCEMENT_TYPE_METADATA.disaster_area;
                  const amphoeSummary = ann.affectedAreas && ann.affectedAreas.length > 0 
                    ? ann.affectedAreas.map(a => `อำเภอ${a.amphoe}`).join(', ') 
                    : 'จังหวัดระยอง';

                  return (
                    <div
                      key={ann.id}
                      onClick={() => setSelectedId(ann.id)}
                      className="bg-[var(--bg-card)] border border-[var(--border-light)] hover:border-[var(--border-medium)] p-5 rounded-[10px] cursor-pointer transition-colors flex flex-col justify-between gap-4 group"
                    >
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${meta.badgeBg}`}>
                            {meta.label}
                          </span>
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-secondary)]">
                            {ann.disasterType}
                          </span>
                          {ann.status === 'terminated' && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                              ยุติสถานการณ์แล้ว
                            </span>
                          )}
                        </div>

                        <h3 className="text-sm font-bold text-[var(--text-primary)] transition-colors line-clamp-2">
                          {ann.title}
                        </h3>

                        <p className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
                          {ann.incidentCause}
                        </p>
                      </div>

                      <div className="pt-3 border-t border-[var(--border-light)] flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                        <span className="flex items-center gap-1 font-medium text-[var(--text-secondary)]">
                          <MapPin className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                          {amphoeSummary}
                        </span>

                        <div className="flex items-center gap-1 text-[var(--text-primary)] font-semibold group-hover:translate-x-0.5 transition-transform">
                          <span>เปิดอ่านฉบับเต็ม</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Official Government Footer with Visitor Counter */}
      <footer className="no-print bg-[var(--bg-card)] border-t border-[var(--border-light)] py-8 px-4 mt-12 transition-colors">
        <div className="max-w-6xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6 text-center md:text-left">
          <div className="flex items-center gap-3 justify-center md:justify-start">
            <img src="/ddpm-logo.svg" alt="DDPM Rayong" className="w-12 h-12 object-contain" />
            <div>
              <div className="text-xs font-bold text-[var(--text-primary)]">
                กองอำนวยการป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง (กปภ.จ.ระยอง)
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง · ศาลากลางจังหวัดระยอง ถ.สุขุมวิท ต.เนินพระ อ.เมืองระยอง จ.ระยอง ๒๑๑๕๐
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-4">
            {/* Visitor Counter Badge */}
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)]">
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
              <span className="text-xs font-medium text-[var(--text-secondary)]">สถิติผู้เข้าชมเว็บไซต์:</span>
              <span className="text-sm font-bold font-mono tabular-nums text-[var(--text-primary)]">
                {visitorCount.toLocaleString()}
              </span>
              <span className="text-[10px] text-[var(--text-muted)]">คน</span>
            </div>

            <a
              href="/"
              className="px-4 py-2 bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] text-xs font-semibold rounded-lg transition-opacity"
            >
              เข้าสู่ระบบสารบรรณ (EDMS)
            </a>
          </div>
        </div>
      </footer>

      {/* QR Code Share Modal */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[var(--bg-card)] border border-[var(--border-medium)] rounded-[10px] max-w-sm w-full p-6 animate-scale-in text-center">
            <h3 className="text-base font-bold text-[var(--text-primary)] mb-1">
              สแกน QR Code ประกาศสาธารณะ
            </h3>
            <p className="text-xs text-[var(--text-muted)] mb-4">
              ใช้กล้องมือถือสแกนเพื่อเปิดดูบนสมาร์ตโฟนทันที
            </p>

            <div className="bg-white p-4 rounded-lg border border-[var(--border-light)] inline-block mx-auto mb-4">
              <img 
                src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(currentUrl)}`}
                alt="QR Code"
                className="w-48 h-48 mx-auto"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleCopyLink}
                className="flex-1 py-2 px-3 bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-opacity"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedLink ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}
              </button>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="py-2 px-4 bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] rounded-lg text-xs font-semibold cursor-pointer transition-colors"
              >
                ปิด
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PublicDisasterAnnouncementPortal;
