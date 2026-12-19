import React, { useState, useEffect } from 'react';
import { 
  Save, Eye, ArrowLeft, Plus, Trash2, Download, Upload, 
  Sparkles, FileText, CheckCircle2, AlertTriangle, RefreshCw, 
  FileCheck, Shield, MapPin, Calendar, Clock, UserCheck
} from 'lucide-react';
import { 
  DisasterAnnouncement, 
  AnnouncementType, 
  AffectedArea, 
  RAYONG_DISTRICTS, 
  DISASTER_TYPES, 
  ANNOUNCEMENT_TYPE_METADATA 
} from '../../../types/disasterAnnouncement';
import DisasterAnnouncementPaper from './DisasterAnnouncementPaper';
import { toThaiNumerals, toArabicNumerals } from '../../../utils/thaiNumeralUtils';

interface DisasterAnnouncementEditorProps {
  initialData?: Partial<DisasterAnnouncement> | null;
  onSave: (announcement: DisasterAnnouncement) => Promise<void>;
  onCancel: () => void;
  currentUser: any;
}

export const DisasterAnnouncementEditor: React.FC<DisasterAnnouncementEditorProps> = ({
  initialData,
  onSave,
  onCancel,
  currentUser
}) => {
  const [activeTab, setActiveTab] = useState<'editor' | 'preview' | 'split'>('split');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showIncidentModal, setShowIncidentModal] = useState(false);
  const [urgentIncidents, setUrgentIncidents] = useState<any[]>([]);
  const [loadingIncidents, setLoadingIncidents] = useState(false);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);

  const now = new Date();
  const thaiMonths = [
    'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
    'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
  ];

  const defaultState: DisasterAnnouncement = {
    id: initialData?.id || `ann_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
    docNumber: initialData?.docNumber || 'รย ๐๐๒๑/ - ',
    announcementType: initialData?.announcementType || 'disaster_area',
    disasterType: initialData?.disasterType || 'อุทกภัย',
    disasterTypeSub: initialData?.disasterTypeSub || '',
    headerAuthority: initialData?.headerAuthority || 'ประกาศกองอำนวยการป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
    title: initialData?.title || 'เขตพื้นที่ประสบสาธารณภัย (อุทกภัย) ในพื้นที่อำเภอแกลง และอำเภอเมืองระยอง',
    incidentCause: initialData?.incidentCause || 'หย่อมความกดอากาศต่ำกำลังแรงบริเวณชายฝั่งประเทศเวียดนามตอนกลางจะเคลื่อนเข้าปกคลุม ภาคตะวันออก ทำให้ฝนตกหนักหลายพื้นที่และเกิดน้ำท่วมขัง',
    incidentStartDate: initialData?.incidentStartDate || '๒๕ กันยายน ๒๕๖๙',
    incidentStartTime: initialData?.incidentStartTime || '๐๗.๐๐ น.',
    isOngoing: initialData?.isOngoing ?? true,
    affectedAreas: initialData?.affectedAreas || [
      {
        amphoe: 'แกลง',
        tambonsCount: '๑๕',
        mubansCount: '๑๔๗',
        communitiesCount: '๑๖',
        incidentDateText: 'เมื่อวันที่ ๒๕ กันยายน ๒๕๖๙ เวลา ๐๗.๐๐ น.',
        statusText: 'ภัยยังไม่สิ้นสุด'
      },
      {
        amphoe: 'เมืองระยอง',
        tambonsCount: '๑',
        mubansCount: '๑๖',
        mubansDetail: '(หมู่ที่ ๑ - ๑๖ ตำบลตะพง)',
        incidentDateText: 'เมื่อวันที่ ๒๖ กันยายน ๒๕๖๙ เวลา ๐๒.๓๕ น.',
        statusText: 'ภัยยังไม่สิ้นสุด'
      }
    ],
    paragraph1Custom: initialData?.paragraph1Custom || '',
    paragraph2Custom: initialData?.paragraph2Custom || '',
    assistanceDurationMonths: initialData?.assistanceDurationMonths || 3,
    assistanceEndDate: initialData?.assistanceEndDate || '',
    extensionReason: initialData?.extensionReason || '',
    amendmentDetails: initialData?.amendmentDetails || '',
    terminationDetails: initialData?.terminationDetails || '',
    announcementDay: initialData?.announcementDay || String(now.getDate()),
    announcementMonth: initialData?.announcementMonth || thaiMonths[now.getMonth()],
    announcementYear: initialData?.announcementYear || String(now.getFullYear() + 543),
    signerName: initialData?.signerName || '(นายไตรภพ  วงศ์ไตรรัตน์)',
    signerPosition: initialData?.signerPosition || 'ผู้ว่าราชการจังหวัดระยอง',
    signerRole: initialData?.signerRole ?? 'ผู้อำนวยการจังหวัด',
    signatureImageUrl: initialData?.signatureImageUrl || '/governor-signature.png',
    signerInkColor: initialData?.signerInkColor || 'blue',
    showSignatureImage: initialData?.showSignatureImage ?? true,
    status: initialData?.status || 'active',
    useThaiNumerals: initialData?.useThaiNumerals ?? true,
    urgentIncidentId: initialData?.urgentIncidentId || null,
    signedPdfUrl: initialData?.signedPdfUrl || null,
    signedPdfFileName: initialData?.signedPdfFileName || null,
    createdBy: initialData?.createdBy || currentUser?.name || 'เจ้าหน้าที่ ปภ.ระยอง',
    createdAt: initialData?.createdAt || now.toISOString(),
    updatedAt: now.toISOString()
  };

  const [formData, setFormData] = useState<DisasterAnnouncement>(defaultState);

  // Update header and title template when announcementType changes
  const handleTypeChange = (newType: AnnouncementType) => {
    const meta = ANNOUNCEMENT_TYPE_METADATA[newType];
    const amphoeNames = formData.affectedAreas.map(a => `อำเภอ${a.amphoe}`).join(' และ');
    const newTitle = `เรื่อง  ${meta.defaultTitlePrefix} (${formData.disasterType}) ในพื้นที่${amphoeNames || 'จังหวัดระยอง'}`;
    
    setFormData(prev => ({
      ...prev,
      announcementType: newType,
      headerAuthority: meta.defaultHeader,
      title: newTitle,
      signerRole: newType === 'emergency_assistance' || newType === 'extension' ? undefined : 'ผู้อำนวยการจังหวัด'
    }));
  };

  // Auto-generate title based on disaster type and affected areas
  const updateAutoTitle = (disasterType: string, areas: AffectedArea[], type: AnnouncementType) => {
    const meta = ANNOUNCEMENT_TYPE_METADATA[type];
    const amphoeNames = areas.length > 0 
      ? areas.map(a => `อำเภอ${a.amphoe}`).join(' และ')
      : 'จังหวัดระยอง';
    return `${meta.defaultTitlePrefix} (${disasterType}) ในพื้นที่${amphoeNames}`;
  };

  // Fetch urgent incidents for the pull modal
  const fetchUrgentIncidents = async () => {
    setLoadingIncidents(true);
    try {
      const res = await fetch('/api/urgent-incidents');
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setUrgentIncidents(json.data);
      }
    } catch (e) {
      console.error('Failed to fetch urgent incidents:', e);
    } finally {
      setLoadingIncidents(false);
    }
  };

  const handleOpenIncidentModal = () => {
    fetchUrgentIncidents();
    setShowIncidentModal(true);
  };

  // Apply data pulled from Urgent Incident Report
  const handleSelectUrgentIncident = (incident: any) => {
    const incidentType = (incident.incidentTypes && incident.incidentTypes.length > 0) 
      ? incident.incidentTypes[0] 
      : (incident.incidentTypeOther || formData.disasterType);

    // Build affected areas from incident location
    const matchedAmphoe = RAYONG_DISTRICTS.find(d => 
      incident.amphoe?.includes(d.name) || incident.location?.includes(d.name)
    )?.name || incident.amphoe || 'เมืองระยอง';

    const newAreas: AffectedArea[] = [{
      amphoe: matchedAmphoe,
      tambonsCount: incident.tambon ? '๑' : '',
      tambonsList: incident.tambon || '',
      mubansCount: incident.muban ? '๑' : '',
      mubansDetail: incident.muban ? `(หมู่บ้าน/ชุมชน ${incident.muban})` : '',
      incidentDateText: incident.startDate ? `เมื่อวันที่ ${incident.startDate}${incident.startTime ? ` เวลา ${incident.startTime} น.` : ''}` : '',
      statusText: incident.severity === 'รุนแรง' ? 'ภัยยังไม่สิ้นสุด' : 'อยู่ระหว่างสำรวจความเสียหาย'
    }];

    const newCause = incident.incidentAppearance || incident.location || formData.incidentCause;

    setFormData(prev => ({
      ...prev,
      disasterType: incidentType,
      incidentCause: newCause,
      incidentStartDate: incident.startDate || prev.incidentStartDate,
      incidentStartTime: incident.startTime || prev.incidentStartTime,
      affectedAreas: newAreas,
      urgentIncidentId: incident.id,
      title: updateAutoTitle(incidentType, newAreas, prev.announcementType)
    }));

    setShowIncidentModal(false);
  };

  // Add an affected area
  const handleAddArea = () => {
    const available = RAYONG_DISTRICTS.find(
      d => !formData.affectedAreas.some(a => a.amphoe === d.name)
    ) || RAYONG_DISTRICTS[0];

    const newAreas = [
      ...formData.affectedAreas,
      {
        amphoe: available.name,
        tambonsCount: '๑',
        tambonsList: available.tambons[0] || '',
        statusText: 'ภัยยังไม่สิ้นสุด'
      }
    ];

    setFormData(prev => ({
      ...prev,
      affectedAreas: newAreas,
      title: updateAutoTitle(prev.disasterType, newAreas, prev.announcementType)
    }));
  };

  // Remove an affected area
  const handleRemoveArea = (index: number) => {
    const newAreas = formData.affectedAreas.filter((_, i) => i !== index);
    setFormData(prev => ({
      ...prev,
      affectedAreas: newAreas,
      title: updateAutoTitle(prev.disasterType, newAreas, prev.announcementType)
    }));
  };

  // Update specific area field
  const handleUpdateArea = (index: number, field: keyof AffectedArea, val: string) => {
    const newAreas = [...formData.affectedAreas];
    newAreas[index] = { ...newAreas[index], [field]: val };
    setFormData(prev => ({
      ...prev,
      affectedAreas: newAreas,
      title: field === 'amphoe' ? updateAutoTitle(prev.disasterType, newAreas, prev.announcementType) : prev.title
    }));
  };

  // Handle PDF file upload
  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingPdf(true);
    const bodyData = new FormData();
    bodyData.append('files', file);
    bodyData.append('subfolder', 'disaster_announcements');

    try {
      const res = await fetch('/api/upload', {
        method: 'POST',
        body: bodyData
      });
      const json = await res.json();
      const uploadedFileUrl = json.url || (json.files && json.files[0]?.url);
      if (json.success && uploadedFileUrl) {
        setFormData(prev => ({
          ...prev,
          signedPdfUrl: uploadedFileUrl,
          signedPdfFileName: file.name
        }));
      } else {
        setEditorError('อัปโหลดไฟล์ไม่สำเร็จ: ' + (json.error || 'โปรดลองใหม่อีกครั้ง'));
      }
    } catch (err: any) {
      setEditorError('เกิดข้อผิดพลาดในการอัปโหลด: ' + err.message);
    } finally {
      setUploadingPdf(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEditorError(null);
    setIsSubmitting(true);
    try {
      await onSave(formData);
    } catch (err: any) {
      setEditorError('เกิดข้อผิดพลาดในการบันทึก: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full flex flex-col gap-6">
      {editorError && (
        <div className="px-4 py-2.5 rounded-[10px] bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-medium flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{editorError}</span>
          </div>
          <button type="button" onClick={() => setEditorError(null)} className="text-xs font-semibold hover:underline cursor-pointer">
            ปิด
          </button>
        </div>
      )}
      {/* Top Header & Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 rounded-2xl shadow-sm">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-xl transition-colors"
            title="กลับไปหน้ารายการ"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Shield className="w-5 h-5 text-blue-600" />
              {initialData?.id ? 'แก้ไขประกาศเขตภัยพิบัติ' : 'ออกประกาศเขตพื้นที่ประสบสาธารณภัย & ให้ความช่วยเหลือ'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              กองอำนวยการป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง (กปภ.จ.ระยอง)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Pull from Urgent Incident Report */}
          <button
            type="button"
            onClick={handleOpenIncidentModal}
            className="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/30 dark:hover:bg-rose-900/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-semibold rounded-xl flex items-center gap-2 transition-all shadow-sm"
          >
            <AlertTriangle className="w-4 h-4 text-rose-600" />
            <span>ดึงจากรายงานเหตุด่วน</span>
          </button>

          {/* View Mode Toggle */}
          <div className="hidden lg:flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setActiveTab('editor')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'editor' 
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs' 
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              แก้ไขข้อมูล
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('split')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'split' 
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs' 
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              แก้ไขควบคู่ตัวอย่าง (Split)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('preview')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'preview' 
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs' 
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              ตัวอย่างกระดาษ A4
            </button>
          </div>

          {/* Save Button */}
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="px-4 py-2 bg-[var(--primary-color)] text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50 text-xs font-semibold rounded-lg flex items-center gap-2 transition-opacity cursor-pointer"
          >
            {isSubmitting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>บันทึกประกาศ</span>
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className={`grid gap-6 ${activeTab === 'split' ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'}`}>
        {/* Editor Form Column */}
        {(activeTab === 'editor' || activeTab === 'split') && (
          <div className={`${activeTab === 'split' ? 'lg:col-span-6 xl:col-span-5' : 'max-w-4xl mx-auto w-full'} flex flex-col gap-6`}>
            {/* 1. Announcement Type Selector */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-2.5">
                ๑. ประเภทประกาศสาธารณภัย (ระเบียบ/กฎหมายที่เกี่ยวข้อง)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(Object.keys(ANNOUNCEMENT_TYPE_METADATA) as AnnouncementType[]).map((tKey) => {
                  const meta = ANNOUNCEMENT_TYPE_METADATA[tKey];
                  const isSelected = formData.announcementType === tKey;
                  return (
                    <button
                      key={tKey}
                      type="button"
                      onClick={() => handleTypeChange(tKey)}
                      className={`text-left p-3 rounded-xl border text-xs transition-all ${
                        isSelected 
                          ? 'bg-blue-50/70 dark:bg-blue-950/40 border-blue-500 text-blue-900 dark:text-blue-200 shadow-xs' 
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <div className="font-bold mb-0.5">{meta.label}</div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">{meta.description}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Disaster Type & Cause Details */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm flex flex-col gap-4">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                ๒. ข้อมูลประเภทภัย และสาเหตุการเกิดเหตุ
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    ประเภทภัยพิบัติหลัก
                  </label>
                  <select
                    value={formData.disasterType}
                    onChange={(e) => {
                      const dt = e.target.value;
                      setFormData(prev => ({
                        ...prev,
                        disasterType: dt,
                        title: updateAutoTitle(dt, prev.affectedAreas, prev.announcementType)
                      }));
                    }}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-blue-500"
                  >
                    {DISASTER_TYPES.map(dt => (
                      <option key={dt} value={dt}>{dt}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    ประเภทย่อย / ลักษณะภัย (ถ้ามี)
                  </label>
                  <input
                    type="text"
                    value={formData.disasterTypeSub || ''}
                    onChange={(e) => setFormData(prev => ({ ...prev, disasterTypeSub: e.target.value }))}
                    placeholder="เช่น น้ำท่วมขังและน้ำป่าไหลหลาก"
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  สาเหตุการเกิดภัย (จะนำไปเติมในย่อหน้าที่ ๑)
                </label>
                <textarea
                  rows={3}
                  value={formData.incidentCause}
                  onChange={(e) => setFormData(prev => ({ ...prev, incidentCause: e.target.value }))}
                  placeholder="เช่น หย่อมความกดอากาศต่ำกำลังแรงบริเวณชายฝั่งประเทศเวียดนามตอนกลางจะเคลื่อนเข้าปกคลุม ภาคตะวันออก ทำให้ฝนตกหนักหลายพื้นที่และเกิดน้ำท่วมขัง"
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    วันที่เริ่มเกิดเหตุ
                  </label>
                  <input
                    type="text"
                    value={formData.incidentStartDate}
                    onChange={(e) => setFormData(prev => ({ ...prev, incidentStartDate: e.target.value }))}
                    placeholder="๒๕ กันยายน ๒๕๖๙"
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    เวลาที่เริ่มเกิดเหตุ
                  </label>
                  <input
                    type="text"
                    value={formData.incidentStartTime || ''}
                    onChange={(e) => setFormData(prev => ({ ...prev, incidentStartTime: e.target.value }))}
                    placeholder="๐๗.๐๐ น."
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                  />
                </div>
              </div>
            </div>

            {/* 3. Affected Areas Breakdown (Amphoe, Tambon, Muban) */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  ๓. พื้นที่ประสบภัย (อำเภอในจังหวัดระยอง)
                </label>
                <button
                  type="button"
                  onClick={handleAddArea}
                  className="px-2.5 py-1 bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 rounded-lg text-xs font-semibold flex items-center gap-1 hover:bg-blue-100 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  เพิ่มอำเภอ
                </button>
              </div>

              {formData.affectedAreas.map((area, index) => (
                <div key={index} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-blue-600" />
                      พื้นที่อันดับที่ {index + 1}: อำเภอ{area.amphoe}
                    </span>
                    {formData.affectedAreas.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveArea(index)}
                        className="text-rose-500 hover:text-rose-700 p-1 rounded-md transition-colors"
                        title="ลบอำเภอนี้"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <label className="text-[11px] text-slate-500 block mb-0.5">เลือกอำเภอ</label>
                      <select
                        value={area.amphoe}
                        onChange={(e) => handleUpdateArea(index, 'amphoe', e.target.value)}
                        className="w-full text-xs p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                      >
                        {RAYONG_DISTRICTS.map(d => (
                          <option key={d.name} value={d.name}>{d.name}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] text-slate-500 block mb-0.5">จำนวนตำบล</label>
                      <input
                        type="text"
                        value={area.tambonsCount || ''}
                        onChange={(e) => handleUpdateArea(index, 'tambonsCount', e.target.value)}
                        placeholder="๑๕"
                        className="w-full text-xs p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] text-slate-500 block mb-0.5">จำนวนหมู่บ้าน</label>
                      <input
                        type="text"
                        value={area.mubansCount || ''}
                        onChange={(e) => handleUpdateArea(index, 'mubansCount', e.target.value)}
                        placeholder="๑๔๗"
                        className="w-full text-xs p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] text-slate-500 block mb-0.5">จำนวนชุมชน</label>
                      <input
                        type="text"
                        value={area.communitiesCount || ''}
                        onChange={(e) => handleUpdateArea(index, 'communitiesCount', e.target.value)}
                        placeholder="๑๖"
                        className="w-full text-xs p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-slate-500 block mb-0.5">ระบุตำบล/หมู่บ้านละเอียด (ถ้ามี)</label>
                      <input
                        type="text"
                        value={area.mubansDetail || ''}
                        onChange={(e) => handleUpdateArea(index, 'mubansDetail', e.target.value)}
                        placeholder="เช่น (หมู่ที่ ๑ - ๑๖ ตำบลตะพง)"
                        className="w-full text-xs p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] text-slate-500 block mb-0.5">วันเวลาเกิดเหตุของพื้นที่นี้</label>
                      <input
                        type="text"
                        value={area.incidentDateText || ''}
                        onChange={(e) => handleUpdateArea(index, 'incidentDateText', e.target.value)}
                        placeholder="เมื่อวันที่ ๒๕ กันยายน ๒๕๖๙ เวลา ๐๗.๐๐ น."
                        className="w-full text-xs p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] text-slate-500 block mb-0.5">สถานะภัยในพื้นที่นี้</label>
                    <input
                      type="text"
                      value={area.statusText || ''}
                      onChange={(e) => handleUpdateArea(index, 'statusText', e.target.value)}
                      placeholder="ภัยยังไม่สิ้นสุด หรือ สถานการณ์คลี่คลายแล้ว"
                      className="w-full text-xs p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* 4. Document Heading & Signer Customization */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm flex flex-col gap-4">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                ๔. ข้อมูลหัวประกาศ วันที่ประกาศ และผู้ลงนาม
              </label>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  หัวข้อเรื่องประกาศ (แสดงใต้หัวประกาศ)
                </label>
                <input
                  type="text"
                  value={formData.title}
                  onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] text-slate-500 block mb-0.5">วันที่ประกาศ ณ</label>
                  <input
                    type="text"
                    value={formData.announcementDay}
                    onChange={(e) => setFormData(prev => ({ ...prev, announcementDay: e.target.value }))}
                    placeholder="๒๖"
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500 block mb-0.5">เดือน</label>
                  <select
                    value={formData.announcementMonth}
                    onChange={(e) => setFormData(prev => ({ ...prev, announcementMonth: e.target.value }))}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                  >
                    {thaiMonths.map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-slate-500 block mb-0.5">พ.ศ.</label>
                  <input
                    type="text"
                    value={formData.announcementYear}
                    onChange={(e) => setFormData(prev => ({ ...prev, announcementYear: e.target.value }))}
                    placeholder="๒๕๖๙"
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    ชื่อผู้มีอำนาจลงนาม
                  </label>
                  <input
                    type="text"
                    value={formData.signerName}
                    onChange={(e) => setFormData(prev => ({ ...prev, signerName: e.target.value }))}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    ตำแหน่งหลัก
                  </label>
                  <input
                    type="text"
                    value={formData.signerPosition}
                    onChange={(e) => setFormData(prev => ({ ...prev, signerPosition: e.target.value }))}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData.showSignatureImage}
                    onChange={(e) => setFormData(prev => ({ ...prev, showSignatureImage: e.target.checked }))}
                    className="rounded text-blue-600 focus:ring-blue-500"
                  />
                  <span className="font-medium text-slate-700 dark:text-slate-300">แสดงลายมือชื่อสแกนน้ำเงินต้นฉบับ</span>
                </label>

                <div className="flex items-center gap-2">
                  <span className="text-slate-500">สีข้อความชื่อผู้ลงนาม:</span>
                  <button
                    type="button"
                    onClick={() => setFormData(prev => ({ ...prev, signerInkColor: 'blue' }))}
                    className={`px-2.5 py-1 rounded-md font-medium text-[11px] ${
                      formData.signerInkColor === 'blue' 
                        ? 'bg-blue-600 text-white' 
                        : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    น้ำเงิน (หมึกจริง)
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData(prev => ({ ...prev, signerInkColor: 'black' }))}
                    className={`px-2.5 py-1 rounded-md font-medium text-[11px] ${
                      formData.signerInkColor === 'black' 
                        ? 'bg-slate-900 text-white' 
                        : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    ดำล้วน
                  </button>
                </div>
              </div>
            </div>

            {/* 5. Signed Official PDF Attachment */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm flex flex-col gap-3">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                ๕. แนบไฟล์ PDF ประกาศต้นฉบับที่ลงนามแล้ว (ถ้ามี)
              </label>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                เมื่อผู้ว่าราชการจังหวัดหรือผู้อำนวยการจังหวัดลงนามจริงแล้ว สามารถสแกนและอัปโหลดไฟล์ PDF เพื่อให้ประชาชนและหน่วยงานดาวน์โหลดฉบับประทับตราได้
              </p>

              <div className="flex items-center gap-3">
                <label className="cursor-pointer px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-medium rounded-xl border border-slate-300 dark:border-slate-700 flex items-center gap-2 transition-colors">
                  <Upload className="w-4 h-4" />
                  <span>{uploadingPdf ? 'กำลังอัปโหลด...' : 'เลือกไฟล์ PDF ต้นฉบับ'}</span>
                  <input
                    type="file"
                    accept="application/pdf"
                    onChange={handlePdfUpload}
                    disabled={uploadingPdf}
                    className="hidden"
                  />
                </label>

                {formData.signedPdfUrl && (
                  <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400 font-medium bg-emerald-50 dark:bg-emerald-950/40 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800">
                    <FileCheck className="w-4 h-4" />
                    <span className="truncate max-w-[200px]">{formData.signedPdfFileName || 'ไฟล์ PDF แนบสำเร็จ'}</span>
                    <a
                      href={formData.signedPdfUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-600 underline ml-1"
                    >
                      เปิดดู
                    </a>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Paper Preview Column */}
        {(activeTab === 'preview' || activeTab === 'split') && (
          <div className={`${activeTab === 'split' ? 'lg:col-span-6 xl:col-span-7' : 'w-full'} flex flex-col items-center overflow-x-auto p-2 bg-slate-100/60 dark:bg-slate-950/40 rounded-2xl border border-slate-200/80 dark:border-slate-800`}>
            <div className="text-xs font-medium text-slate-500 mb-3 flex items-center gap-1.5">
              <Eye className="w-4 h-4 text-blue-600" />
              <span>ตัวอย่างหน้ากระดาษ A4 เหมือนต้นฉบับราชการ (Auto Render)</span>
            </div>
            <DisasterAnnouncementPaper data={formData} />
          </div>
        )}
      </div>

      {/* Modal: Pull Data from Urgent Incident Report */}
      {showIncidentModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl animate-scale-in max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-rose-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  เลือกรายงานเหตุด่วนเพื่อออกประกาศ
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowIncidentModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1 text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 my-3">
              ระบบจะดึงชนิดภัย สถานที่เกิดภัย (อำเภอ/ตำบล/หมู่บ้าน) วันเวลา และความเสียหายเบื้องต้นมาเติมลงในร่างประกาศอัตโนมัติ
            </p>

            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {loadingIncidents ? (
                <div className="p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-blue-600" />
                  กำลังโหลดรายการเหตุด่วน...
                </div>
              ) : urgentIncidents.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  ไม่พบรายงานเหตุด่วนในระบบ สามารถกรอกข้อมูลลงในฟอร์มประกาศได้โดยตรง
                </div>
              ) : (
                urgentIncidents.map((inc) => (
                  <div
                    key={inc.id}
                    onClick={() => handleSelectUrgentIncident(inc)}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-500 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 cursor-pointer transition-all flex items-start justify-between gap-3 group"
                  >
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-bold text-xs text-slate-900 dark:text-white group-hover:text-blue-600">
                          {inc.docNumber || 'เหตุด่วนสาธารณภัย'}
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300">
                          {Array.isArray(inc.incidentTypes) ? inc.incidentTypes.join(', ') : inc.incidentTypes || 'สาธารณภัย'}
                        </span>
                        {inc.severity && (
                          <span className="text-[10px] text-slate-500">
                            ระดับ: {inc.severity}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300 line-clamp-1 mb-1">
                        {inc.location || 'ไม่ระบุสถานที่'}
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-3">
                        <span>วันที่เกิดเหตุ: {inc.startDate || '-'} {inc.startTime ? `(${inc.startTime} น.)` : ''}</span>
                        {inc.affectedPeople && <span>ผู้เดือดร้อน: {inc.affectedPeople} คน</span>}
                      </div>
                    </div>

                    <button
                      type="button"
                      className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-semibold shrink-0 group-hover:bg-blue-700 shadow-xs"
                    >
                      เลือกรายการนี้
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setShowIncidentModal(false)}
                className="py-1.5 px-4 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold rounded-xl"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DisasterAnnouncementEditor;
