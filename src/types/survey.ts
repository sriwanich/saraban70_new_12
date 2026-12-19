export type SurveyQuestionType =
  | 'single_choice'
  | 'multiple_choice'
  | 'dropdown'
  | 'text_short'
  | 'text_long'
  | 'rating_stars'
  | 'likert_scale'
  | 'matrix_rating'
  | 'slider_score'
  | 'nps'
  | 'ranking'
  | 'cascading_dropdown'
  | 'date_time'
  | 'file_upload'
  | 'signature'
  | 'contact_info'
  | 'rsvp_status'
  | 'section_header';

export interface SurveyOption {
  id: string;
  text: string;
  score?: number;
  imageUrl?: string;
}

export interface SurveyMatrixRow {
  id: string;
  text: string;
}

export interface SurveyMatrixCol {
  id: string;
  text: string;
  score?: number;
}

export interface SurveyLogicCondition {
  id: string;
  triggerQuestionId: string;
  operator:
    | 'equals'
    | 'not_equals'
    | 'contains'
    | 'not_contains'
    | 'greater_than'
    | 'greater_than_or_equal'
    | 'less_than'
    | 'less_than_or_equal'
    | 'is_empty'
    | 'is_not_empty'
    | 'is_answered';
  triggerValue?: any;
  matrixRowId?: string;
}

export interface SurveyLogicRule {
  id: string;
  name?: string;
  action: 'show' | 'hide' | 'jump_to_question' | 'jump_to_end' | 'require';
  conditionMatch: 'all' | 'any'; // AND vs OR
  conditions: SurveyLogicCondition[];
  targetQuestionId?: string; // For jump_to_question
  description?: string;
  
  // Legacy single-condition fallback fields
  triggerQuestionId?: string;
  operator?: 'equals' | 'not_equals' | 'contains' | 'greater_than' | 'less_than';
  triggerValue?: string | number;
}

export interface SurveyQuestion {
  id: string;
  type: SurveyQuestionType;
  title: string;
  description?: string;
  required: boolean;
  options?: SurveyOption[];
  matrixRows?: SurveyMatrixRow[];
  matrixCols?: SurveyMatrixCol[];
  minScore?: number;
  maxScore?: number;
  step?: number;
  placeholder?: string;
  allowOther?: boolean;
  maxSelect?: number;
  minSelect?: number;
  logicRules?: SurveyLogicRule[];
  sectionIndex?: number;
  scoreWeight?: number;

  // SurveyKing Enterprise Extensions
  points?: number; // คะแนนข้อสอบ (Exam question points)
  correctOptionId?: string; // รหัสตัวเลือกที่ถูกต้องสำหรับโหมดข้อสอบ
  explanation?: string; // เฉลยและคำอธิบายข้อสอบ
  rankingItems?: Array<{ id: string; text: string }>; // รายการสำหรับจัดอันดับ
  cascadingData?: Record<string, string[]>; // ข้อมูลตัวเลือกลำดับขั้น (เช่น อำเภอ -> ตำบล)
  npsMinLabel?: string; // ข้อความกำกับคะแนนต่ำสุด (เช่น ไม่แนะนำแน่นอน)
  npsMaxLabel?: string; // ข้อความกำกับคะแนนสูงสุด (เช่น แนะนำอย่างยิ่ง)
}

export interface SurveyThemeConfig {
  presetId?: 'thai_gov' | 'disaster_alert' | 'royal_purple' | 'emerald_eco' | 'midnight_dark' | 'pastel_rose' | 'rayong_azure' | 'futuristic_cyan' | 'custom';
  primaryColor?: string;
  accentColor?: string;
  bgColor?: string;
  cardBgColor?: string;
  textColor?: string;
  fontFamily?: 'sarabun' | 'prompt' | 'kanit' | 'noto_sans' | 'inter';
  borderRadius?: 'none' | 'sm' | 'md' | 'lg' | 'xl' | 'full';
  headerStyle?: 'solid' | 'gradient' | 'banner_pattern' | 'image_bg';
  headerGradientFrom?: string;
  headerGradientTo?: string;
  headerPattern?: 'none' | 'dots' | 'grid' | 'waves' | 'thai_motif';
  cardShadow?: 'none' | 'sm' | 'md' | 'lg' | 'glow';
  buttonStyle?: 'filled' | 'gradient' | 'soft' | 'outline';
}

export interface SurveySettings {
  status: 'draft' | 'published' | 'paused' | 'archived';
  isOpen?: boolean; // เปิด-ปิดรับคำตอบ
  resolvedLogoUrl?: string; // ตราสัญลักษณ์ที่เรโซลูชันแล้วสำหรับการแสดงผลบนมือถือ/อุปกรณ์อื่น
  themeColor: string;
  themeConfig?: SurveyThemeConfig;
  headerImageUrl?: string;
  headerLogoType: 'garuda' | 'ddpm' | 'rayong' | 'custom' | 'none';
  customLogoUrl?: string;
  showProgressBar: boolean;
  showQuestionNumbers: boolean;
  allowAnonymous: boolean;
  requireLogin: boolean;
  limitOneResponsePerDevice: boolean;
  passwordProtection?: string;
  maxTotalResponses?: number;
  maxResponses?: number;
  startDate?: string;
  endDate?: string;
  thankYouTitle: string;
  thankYouMessage: string;
  redirectUrl?: string;
  showSummaryToRespondents: boolean;
  linkedDocId?: string;
  linkedDocNumber?: string;
  targetAudience?: string;

  // SurveyKing Enterprise Exam, Anti-Cheating & Workflow Settings
  projectType?: 'survey' | 'exam' | '360_eval' | 'voting' | 'inspection';
  isExamMode?: boolean; // โหมดข้อสอบ/แบบทดสอบวัดผล
  passingScore?: number; // เกณฑ์ผ่าน (เช่น 70%)
  timeLimitMinutes?: number; // เวลาจำกัดในการทำแบบทดสอบ (นาที) จับเวลาถอยหลัง
  showScoreAfterSubmit?: boolean; // แสดงคะแนนทันทีหลังส่ง
  showCorrectAnswers?: boolean; // แสดงเฉลยคำตอบที่ถูกต้อง
  certificateOnPass?: boolean; // ออกใบรับรอง/เกียรติบัตรอิเล็กทรอนิกส์เมื่อสอบผ่าน
  enablePaging?: boolean; // แบ่งหน้าทำแบบสำรวจเป็นขั้นตอน (Multi-page Wizard)
  questionsPerPage?: number; // จำนวนข้อต่อหน้า
  allowedDepartments?: string[]; // กำหนดแผนก/ฝ่ายที่มีสิทธิ์ตอบแบบสำรวจ
  quotaReachedMessage?: string; // ข้อความเมื่อจำนวนผู้ตอบครบโควตาแล้ว

  // SurveyKing Anti-Cheating & Integrity Proctoring
  antiCheatingEnabled?: boolean; // เปิดใช้งานระบบป้องกันการทุจริตแบบเรียลไทม์
  maxScreenSwitches?: number; // จำนวนครั้งที่อนุญาตให้สลับหน้าจอ/แท็บ (เช่น 3 ครั้ง)
  disableCopyPaste?: boolean; // ห้ามคัดลอกโจทย์/วางคำตอบ/ห้ามคลิกขวา
  shuffleQuestions?: boolean; // สุ่มสลับลำดับข้อสอบ
  shuffleOptions?: boolean; // สุ่มสลับตัวเลือกของคำถาม
  forceFullscreen?: boolean; // บังคับหรือแนะนำโหมดเต็มจอขณะทำข้อสอบ
  requireApprovalWorkflow?: boolean; // ต้องผ่านการตรวจทานและอนุมัติผล (Workflow Audit)
  inspectionLocationEnabled?: boolean; // บันทึกพิกัด GPS สำหรับแบบตรวจหน้างาน

  // RSVP / Acknowledgment Specific Settings
  isRsvpForm?: boolean;
  rsvpEventTitle?: string;
  rsvpEventDate?: string;
  rsvpEventLocation?: string;
  rsvpDeadlineDate?: string;
  rsvpContactPhone?: string;
  showRsvpReceipt?: boolean;
}

export interface Survey {
  id: string;
  title: string;
  description: string;
  category: 'satisfaction' | 'disaster_readiness' | 'training' | 'assessment' | 'public_feedback' | 'rsvp_acknowledgment' | 'general';
  categoryLabel: string;
  department: string;
  creatorId: string;
  creatorName: string;
  createdAt: string;
  updatedAt: string;
  questions: SurveyQuestion[];
  settings: SurveySettings;
  viewCount: number;
  responseCount: number;
}

export interface SurveyResponse {
  id: string;
  surveyId: string;
  surveyTitle?: string;
  answers: Record<string, any>;
  respondentName?: string;
  respondentDepartment?: string;
  respondentPosition?: string;
  respondentPhone?: string;
  respondentEmail?: string;
  respondentIp?: string;
  submittedAt: string;
  deviceInfo?: string;
  timeSpentSeconds?: number;
  score?: number;
  totalScore?: number;
  maxScore?: number;
  scorePercent?: number;
  isPassed?: boolean;
  passed?: boolean;

  // SurveyKing Enterprise Proctoring & Anti-Cheating Logs
  screenSwitchCount?: number;
  isDisqualified?: boolean;
  disqualificationReason?: string;

  // SurveyKing Enterprise Workflow Audit & Review
  reviewStatus?: 'pending' | 'verified' | 'approved' | 'flagged' | 'rejected';
  reviewerNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;

  // 360 Evaluation Role
  evaluatorRole?: 'self' | 'supervisor' | 'peer' | 'subordinate';

  // Inspection Geo-coordinates
  locationCoordinates?: {
    latitude: number;
    longitude: number;
    address?: string;
  };
}

export interface QuestionBankItem {
  id: string;
  category: 'gov_service' | 'fire_safety' | 'ics_command' | 'hazmat' | 'competency_360' | 'workplace_culture' | 'inspection' | 'general';
  categoryLabel: string;
  question: SurveyQuestion;
  tags: string[];
  difficulty?: 'easy' | 'medium' | 'hard';
  author?: string;
}

export interface SurveySummaryStats {
  totalSurveys: number;
  activeSurveys: number;
  totalResponses: number;
  completionRate: number;
  avgSatisfactionScore: number;
}
