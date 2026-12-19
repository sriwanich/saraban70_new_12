export type AnnouncementType = 
  | 'disaster_area'           // ประกาศเขตพื้นที่ประสบสาธารณภัย (พรบ. ปภ. ๒๕๕๐)
  | 'emergency_assistance'    // ประกาศเขตการให้ความช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉิน (ระเบียบ กค. ๒๕๖๒ ข้อ ๒๐ (๒))
  | 'termination'             // ประกาศยุติสถานการณ์สาธารณภัย / ยุติภัยกรณีฉุกเฉิน
  | 'extension'               // ประกาศขยายระยะเวลาการให้ความช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉิน
  | 'amendment';              // ประกาศแก้ไขเพิ่มเติมเขตพื้นที่ประสบสาธารณภัย / เขตการให้ความช่วยเหลือฯ

export type DisasterStatus = 'draft' | 'active' | 'extended' | 'terminated' | 'cancelled';

export interface AffectedArea {
  amphoe: string;
  tambonsCount?: string;
  tambonsList?: string;
  mubansCount?: string;
  mubansDetail?: string;
  communitiesCount?: string;
  incidentDateText?: string;
  statusText?: string;
}

export interface DisasterAnnouncement {
  id: string;
  docNumber: string;                 // เช่น "รย ๐๐๒๑/ - " หรือเลขประกาศ
  announcementType: AnnouncementType;
  disasterType: string;               // เช่น "อุทกภัย", "วาตภัย", "ภัยแล้ง", "อัคคีภัย"
  disasterTypeSub?: string;          // เช่น "น้ำท่วมขังและน้ำป่าไหลหลาก"
  headerAuthority: string;           // "ประกาศกองอำนวยการป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง" หรือ "ประกาศจังหวัดระยอง"
  title: string;                     // "เรื่อง  เขตพื้นที่ประสบสาธารณภัย (อุทกภัย) ในพื้นที่อำเภอ..."
  incidentCause: string;             // สาเหตุการเกิดภัย
  incidentStartDate: string;         // วันที่เริ่มเกิดภัย เช่น "๒๕ กันยายน ๒๕๖๙"
  incidentStartTime?: string;        // เวลา เช่น "๐๗.๐๐ น."
  isOngoing: boolean;                // ภัยยังไม่สิ้นสุด หรือ สิ้นสุดแล้ว
  affectedAreas: AffectedArea[];     // รายละเอียดแต่ละอำเภอ/ตำบล/หมู่บ้าน
  paragraph1Custom?: string;         // เนื้อหาย่อหน้าที่ 1 (หากต้องการแก้ไขเอง)
  paragraph2Custom?: string;         // เนื้อหาย่อหน้าที่ 2 (หากต้องการแก้ไขเอง)
  assistanceDurationMonths?: number; // ระยะเวลาให้ความช่วยเหลือ (ไม่เกิน ๓ เดือน ตามระเบียบ กค.)
  assistanceEndDate?: string;        // วันสิ้นสุดระยะเวลาช่วยเหลือ
  extensionReason?: string;          // เหตุผลการขยายเวลา (กรณีเป็นประกาศขยายเวลา)
  amendmentDetails?: string;         // รายละเอียดการแก้ไขเพิ่มเติม
  terminationDetails?: string;       // รายละเอียดการยุติสถานการณ์ภัย
  announcementDay: string;           // วันที่ประกาศ เช่น "๒๖"
  announcementMonth: string;         // เดือน เช่น "กันยายน"
  announcementYear: string;          // ปี พ.ศ. เช่น "๒๕๖๙"
  signerName: string;                // default "(นายไตรภพ  วงศ์ไตรรัตน์)"
  signerPosition: string;            // default "ผู้ว่าราชการจังหวัดระยอง"
  signerRole?: string;               // default "ผู้อำนวยการจังหวัด"
  signatureImageUrl?: string;        // default "/governor-signature.png"
  signerInkColor?: 'blue' | 'black'; // default 'blue'
  showSignatureImage: boolean;       // แสดงลายมือชื่อสแกนหรือไม่
  status: DisasterStatus;
  useThaiNumerals: boolean;          // แปลงเลขอารบิกเป็นเลขไทยอัตโนมัติ
  urgentIncidentId?: string | null;  // เชื่อมโยงกับแบบรายงานเหตุด่วน
  signedPdfUrl?: string | null;      // ไฟล์ PDF ต้นฉบับที่ลงนามแล้ว
  signedPdfFileName?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export const RAYONG_DISTRICTS: { name: string; tambons: string[] }[] = [
  {
    name: 'เมืองระยอง',
    tambons: [
      'ท่าประดู่', 'ปากน้ำ', 'เชิงเนิน', 'ตะพง', 'เพ', 'กะเฉด', 
      'แกลง', 'บ้านแลง', 'นาตาขวัญ', 'เนินพระ', 'มาบตาพุด', 
      'ห้วยโป่ง', 'ทับมา', 'น้ำคอก', 'หนองสนม'
    ]
  },
  {
    name: 'แกลง',
    tambons: [
      'ทางเกวียน', 'วังหว้า', 'ชากโดน', 'เนินฆ้อ', 'กร่ำ', 'ชากพง', 
      'กระแสบน', 'บ้านนา', 'ทุ่งควายกิน', 'กองดิน', 'คลองปูน', 
      'พังราด', 'ปากน้ำประแส', 'ห้วยยาง', 'สองสลึง'
    ]
  },
  {
    name: 'บ้านค่าย',
    tambons: ['บ้านค่าย', 'หนองละลอก', 'หนองตะพาน', 'ตาขัน', 'บางบุตร', 'หนองบัว', 'ชากบก']
  },
  {
    name: 'บ้านฉาง',
    tambons: ['สำนักท้อน', 'พลา', 'บ้านฉาง']
  },
  {
    name: 'ปลวกแดง',
    tambons: ['ปลวกแดง', 'ตาสิทธิ์', 'ละหาร', 'แม่น้ำคู้', 'มาบยางพร', 'หนองไร่']
  },
  {
    name: 'วังจันทร์',
    tambons: ['วังจันทร์', 'ชุมแสง', 'ป่ายุบใน', 'พลองตาเอี่ยม']
  },
  {
    name: 'เขาชะเมา',
    tambons: ['น้ำเป็น', 'ห้วยทับมอญ', 'ชำฆ้อ', 'เขาน้อย']
  },
  {
    name: 'นิคมพัฒนา',
    tambons: ['นิคมพัฒนา', 'พนานิคม', 'มะขามคู่', 'มาบข่า']
  }
];

export const DISASTER_TYPES = [
  'อุทกภัย',
  'วาตภัย',
  'ภัยแล้ง',
  'อัคคีภัย',
  'ไฟป่าและหมอกควัน',
  'ดินโคลนถล่ม',
  'ภัยหนาว',
  'แผ่นดินไหวและอาคารถล่ม',
  'คลื่นซัดฝั่ง / ภัยทางทะเล',
  'สารเคมีและวัตถุอันตราย',
  'โรคระบาดพืช / แมลงศัตรูพืช',
  'โรคระบาดสัตว์',
  'อื่นๆ'
];

export const ANNOUNCEMENT_TYPE_METADATA: Record<AnnouncementType, {
  label: string;
  defaultHeader: string;
  defaultTitlePrefix: string;
  description: string;
  badgeBg: string;
}> = {
  disaster_area: {
    label: 'ประกาศเขตพื้นที่ประสบสาธารณภัย (ทุกภัย)',
    defaultHeader: 'ประกาศกองอำนวยการป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
    defaultTitlePrefix: 'เขตพื้นที่ประสบสาธารณภัย',
    description: 'ตามพระราชบัญญัติป้องกันและบรรเทาสาธารณภัย พ.ศ. ๒๕๕๐',
    badgeBg: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20'
  },
  emergency_assistance: {
    label: 'ประกาศเขตการให้ความช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉิน (ทุกภัย)',
    defaultHeader: 'ประกาศจังหวัดระยอง',
    defaultTitlePrefix: 'เขตการให้ความช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉิน',
    description: 'ตามระเบียบกระทรวงการคลังฯ พ.ศ. ๒๕๖๒ ข้อ ๒๐ (๒) (ไม่เกิน ๓ เดือน)',
    badgeBg: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
  },
  termination: {
    label: 'ประกาศยุติสถานการณ์สาธารณภัย / ยุติภัยพิบัติกรณีฉุกเฉิน',
    defaultHeader: 'ประกาศกองอำนวยการป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
    defaultTitlePrefix: 'การยุติสถานการณ์สาธารณภัย',
    description: 'เมื่อสถานการณ์ภัยได้สิ้นสุดลงหรือเข้าสู่ภาวะปกติ',
    badgeBg: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
  },
  extension: {
    label: 'ประกาศขยายระยะเวลาการให้ความช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉิน',
    defaultHeader: 'ประกาศจังหวัดระยอง',
    defaultTitlePrefix: 'การขยายระยะเวลาการให้ความช่วยเหลือผู้ประสบภัยพิบัติกรณีฉุกเฉิน',
    description: 'ขยายระยะเวลาการให้ความช่วยเหลือตามระเบียบกระทรวงการคลังฯ',
    badgeBg: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20'
  },
  amendment: {
    label: 'ประกาศแก้ไขเพิ่มเติมเขตพื้นที่ประสบสาธารณภัย / เขตการให้ความช่วยเหลือฯ',
    defaultHeader: 'ประกาศกองอำนวยการป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
    defaultTitlePrefix: 'การแก้ไขเพิ่มเติมเขตพื้นที่ประสบสาธารณภัย',
    description: 'เพิ่มเติมหมู่บ้าน/ตำบลที่สำรวจพบความเสียหายเพิ่มเติมภายหลัง',
    badgeBg: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20'
  }
};
