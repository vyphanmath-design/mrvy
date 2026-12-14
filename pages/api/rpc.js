// pages/api/rpc.js
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '10mb',
    },
  },
};

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || 'https://sflozzrvmthxaojxqboo.supabase.co';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_KEY;
  if (!key) {
    throw new Error('Chưa cài đặt SUPABASE_SERVICE_ROLE_KEY trong mục Environment Variables của Vercel!');
  }
  return createClient(url, key);
}

// --- HÀM VƯỢT GIỚI HẠN 1000 DÒNG CỦA SUPABASE (LẤY TOÀN BỘ 100% DỮ LIỆU) ---
async function fetchAllRows(supabase, tableName, orderCol = 'id', ascending = true, studentId = null) {
  let allData = [];
  let from = 0;
  const step = 1000;

  while (true) {
    let query = supabase.from(tableName).select('*');
    if (studentId !== null) query = query.eq('ma_hs', studentId);
    if (orderCol) {
      query = query.order(orderCol, { ascending });
    }
    const { data, error } = await query.range(from, from + step - 1);
    if (error) throw new Error('Không thể tải đủ bảng ' + tableName + ': ' + error.message);
    if (!Array.isArray(data)) throw new Error('Dữ liệu bảng ' + tableName + ' không hợp lệ');
    if (data.length === 0) break;

    allData = allData.concat(data);
    if (data.length < step) break; // Đã lấy hết trang cuối
    from += step;
  }

  return allData;
}

// --- HÀM TRỢ GIÚP DÙNG CHUNG ---
function formatStudentId(id) {
  if (!id && id !== 0) return '';
  const clean = String(id).trim().replace(/\D/g, '').replace(/^0+/, '');
  if (clean === '') return String(id).trim().replace(/'/g, '');
  return ('000' + clean).slice(-3);
}

function formatPhone(val) {
  if (!val && val !== 0) return '';
  const s = String(val).replace(/\D/g, '').trim();
  if (!s) return '';
  return s.startsWith('0') ? s : '0' + s;
}

// ĐĂNG NHẬP HS: ID = SĐT; mã HS vẫn là khóa nội bộ cho điểm danh/học phí.
// Mật khẩu mặc định "123" chỉ hợp lệ trước khi HS đổi mật khẩu.
function studentPasswordDigest_(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}
function studentPasswordHash_(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return 'scrypt$' + salt + '$' + studentPasswordDigest_(password, salt);
}
function verifyStudentPassword_(password, stored) {
  const value = String(stored || '').trim();
  if (!value) return String(password) === '123';
  const m = /^scrypt\$([a-f0-9]{32})\$([a-f0-9]{128})$/i.exec(value);
  if (!m) return false;
  const actual = Buffer.from(studentPasswordDigest_(password,m[1]), 'hex');
  const expected = Buffer.from(m[2], 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
function studentPhone_(value) {
  const p = formatPhone(value);
  return /^0\d{9}$/.test(p) ? p : '';
}

// Nghỉ học: kiểm tra RIÊNG trạng thái và ghi chú. Hồ sơ nghỉ tạm vẫn có trong hoc_sinh.
// Không dùng ghi chú thông thường để xác định nghỉ học (chỉ nhãn nghỉ rõ ràng).
function studentInactive_(row) {
  const plain = value => String(value || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toUpperCase();
  const status = plain(row?.trang_thai);
  const note = plain(row?.ghi_chu);
  return /NGHI/.test(status) || /\bDA\s+NGHI\s+HOC\b|\bNGHI\s+TU\s+NGAY\b/.test(note);
}

// Thu hồi token khi học sinh nghỉ; mã HS giữ nguyên, không ảnh hưởng hồ sơ/học phí.
async function revokeStudentSessions_(supabase, studentId) {
  const id = formatStudentId(studentId);
  if (!id) return;
  const { error } = await supabase.from('mrvy_sessions').delete()
    .eq('username', id).eq('role', 'STUDENT');
  if (error) throw new Error('Không thu hồi được phiên học sinh đã nghỉ: ' + error.message);
}

function cleanName(s) {
  return String(s || '').toLowerCase().trim().replace(/\s+/g, ' ');
}

function toStandardDateStr(dStr) {
  if (!dStr) return '';
  const str = String(dStr).trim();
  if (str.includes('/')) {
    const parts = str.split('/');
    if (parts.length === 3) {
      return `${parts[2]}-${('0' + parts[1]).slice(-2)}-${('0' + parts[0]).slice(-2)}`;
    }
  }
  return str.includes('T') ? str.split('T')[0] : str;
}

function getTodayVN() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
}

function getNowDateTimeVN() {
  const now = new Date();
  const datePart = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now);
  const timePart = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(now);
  return `${datePart} ${timePart}`;
}

function hashPassword_(password) {
  const rawPass = String(password || '').trim();
  return crypto.createHash('sha256').update(rawPass, 'utf8').digest('hex');
}

// PHIÊN ĐĂNG NHẬP BỀN VỮNG: token ngẫu nhiên lưu trên Supabase, không tự hết hạn.
// Chạy file tao_bang_phien_dang_nhap.sql trong Supabase SQL Editor trước khi triển khai.
async function createPersistentSession_(supabase, userObj) {
  const token = crypto.randomBytes(32).toString('hex');
  const { error } = await supabase.from('mrvy_sessions').insert({
    token_hash: crypto.createHash('sha256').update(token).digest('hex'),
    username: String(userObj.username || ''),
    name: String(userObj.name || ''),
    role: String(userObj.role || 'STUDENT').toUpperCase().trim()
  });
  if (error) throw new Error('Không tạo được phiên đăng nhập: ' + error.message);
  return token;
}

async function verifySessionToken_(supabase, token) {
  if (!token || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const { data, error } = await supabase
    .from('mrvy_sessions')
    .select('username,name,role')
    .eq('token_hash', tokenHash)
    .maybeSingle();
  if (error) throw new Error('Không kiểm tra được phiên đăng nhập: ' + error.message);
  if (!data) return null;
  // Mỗi lần kiểm tra phiên HS đều xác minh trạng thái hiện tại: token cũ cũng bị khóa.
  if (String(data.role || '').toUpperCase().trim() === 'STUDENT') {
    const id = formatStudentId(data.username);
    const { data: student, error: stuError } = await supabase.from('hoc_sinh')
      .select('ma_hs,trang_thai,ghi_chu').eq('ma_hs', id).maybeSingle();
    if (stuError) throw new Error('Không xác minh được trạng thái học sinh: ' + stuError.message);
    if (!student || studentInactive_(student)) return null;
  }
  return { username: data.username, name: data.name, role: data.role };
}

async function requireRole_(supabase, token, allowedRoles) {
  const session = await verifySessionToken_(supabase, token);
  if (!session) {
    throw new Error('Từ chối truy cập: Phiên đăng nhập đã hết hạn hoặc không hợp lệ!');
  }
  const role = String(session.role || '').toUpperCase().trim();
  if (allowedRoles.indexOf(role) === -1) {
    throw new Error('Từ chối truy cập: Tài khoản của bạn không có quyền thực hiện hành động này!');
  }
  return session;
}

async function clearClassHistoryAfterInactive_(supabase, studentId) {
  const id = formatStudentId(studentId);
  if (!/^\d{3}$/.test(id)) throw new Error('Mã học sinh cần dọn lịch sử không hợp lệ');
  const {data:current,error:lookupErr} = await supabase.from('hoc_sinh')
    .select('ma_hs,lop,truong_khoi,trang_thai,ghi_chu')
    .eq('ma_hs',id).maybeSingle();
  if (lookupErr) throw new Error('Không kiểm tra được trạng thái học sinh trước khi dọn lịch sử: ' + lookupErr.message);
  if (current && !studentInactive_(current) &&
      !mrvyPromotionWaiting_(current.lop) && !mrvyPromotionWaiting_(current.truong_khoi)) {
    throw new Error('Từ chối xóa lịch sử chuyển lớp: học sinh vẫn đang học');
  }
  const {error:deleteErr} = await supabase.from('mrvy_lich_su_chuyen_lop')
    .delete().eq('ma_hs',id);
  if (deleteErr) throw new Error('Chưa dọn được lịch sử chuyển lớp: ' + deleteErr.message);
}

async function clearStudentDataFromDB_(supabase, studentId) {
  const targetId = formatStudentId(studentId);
  if (!targetId) return;
  const {error}=await supabase.rpc('mrvy_clear_student_data_atomic',{p_id:targetId});
  if(error)throw new Error('Không xóa sạch được lịch sử HS nghỉ: '+error.message);
  await clearClassHistoryAfterInactive_(supabase,targetId);
}

async function clearClassHistoryAfterYearPromotion_(supabase, promoted) {
  const ids=[...new Set((promoted||[]).map(row=>formatStudentId(row.id)))].filter(id=>/^\d{3}$/.test(id));
  if(!ids.length)return {count:0,pending:[]};
  const {data:currentRows,error:lookupErr}=await supabase.from('hoc_sinh')
    .select('ma_hs,lop,truong_khoi,trang_thai,ghi_chu').in('ma_hs',ids);
  if(lookupErr)throw new Error('Không đối chiếu được học sinh sau khi thăng lớp: '+lookupErr.message);
  const activeById=new Map((currentRows||[]).map(row=>[formatStudentId(row.ma_hs),row]));
  const eligible=ids.filter(id=>{
    const row=activeById.get(id);
    return !row || studentInactive_(row) || mrvyPromotionWaiting_(row.lop) || mrvyPromotionWaiting_(row.truong_khoi);
  });
  if(eligible.length){
    const {error:deleteErr}=await supabase.from('mrvy_lich_su_chuyen_lop')
      .delete().in('ma_hs',eligible);
    if(deleteErr)throw new Error('Chưa dọn được lịch sử chuyển lớp sau thăng năm học: '+deleteErr.message);
  }
  return {count:eligible.length,pending:ids.filter(id=>!eligible.includes(id))};
}

// MRVY - Nghỉ học: chốt nợ vào ghi chú rồi giữ nguyên cơ chế xóa lịch sử học phí và điểm danh cũ.
function leaveDateLabel_(dateISO) {
  const m = String(dateISO).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `Nghỉ từ ngày ${m[3]}/${m[2]}/${m[1]}` : '';
}
function stripLeaveDate_(note) {
  return String(note || '').replace(/\n?Nghỉ từ ngày \d{2}\/\d{2}\/\d{4}(?=\s|$)/gi, '').trim();
}
function withLeaveDate_(note) {
  const clean = stripLeaveDate_(note);
  const suffix = leaveDateLabel_(getTodayVN());
  return clean ? clean + '\n' + suffix : suffix;
}
function withDebtSnapshot_(note, debtSnapshot) {
  let s = String(note || '').trim();
  const debt = String(debtSnapshot || '').trim();
  if (!debt) return s;
  if (!/^\[NỢ HP:\s*[\s\S]*\]$/.test(debt) || debt.length > 1500) throw new Error('Dữ liệu chốt nợ không hợp lệ');
  return (s.replace(/\[NỢ HP:[^\]]*\]/g, '').trim() + '\n' + debt).trim();
}
function mapArchiveStudent_(r) {
  return {
    id: String(r.ma_hs || '').trim().replace(/'/g,''),
    date: toStandardDateStr(r.thoi_gian), name: String(r.ho_va_ten || '').trim(),
    grade: String(r.truong_khoi || '').trim(), className: String(r.lop || '').trim(),
    school: String(r.truong || '').trim(), phone: formatPhone(r.sdt_hs),
    parentPhone: formatPhone(r.sdt_phu_huynh),
    parentName: String(r.ten_phu_huynh || '').trim(),
    parentRelation: String(r.quan_he_phu_huynh || '').trim(),
    note: String(r.ghi_chu || '').trim(), statusNghi: String(r.trang_thai || 'ĐÃ NGHỈ HỌC').trim(),
    startMonth: String(r.thang_bat_dau || '').trim(),
    archivedAt: String(r.archived_at || '').trim(),
    nguoi_gioi_thieu: String(r.nguoi_gioi_thieu || '').trim()
  };
}
async function readArchiveRows_(supabase) {
  const results = [];
  for (let offset = 0; ; offset += 1000) {
    const {data,error} = await supabase.from('hoc_sinh_nghi').select('*')
      .order('id', {ascending:true}).range(offset,offset+999);
    if (error) throw new Error('Không đọc được kho hoc_sinh_nghi: ' + error.message);
    if (!Array.isArray(data)) throw new Error('Dữ liệu kho nghỉ không hợp lệ');
    results.push(...data);
    if (data.length < 1000) break;
  }
  return results;
}
async function archiveOneStudent_(supabase, studentId) {
  const targetId = formatStudentId(studentId);
  if (!targetId) throw new Error('Mã học sinh không hợp lệ');
  const {data:original,error:readErr} = await supabase.from('hoc_sinh')
    .select('*').eq('ma_hs',targetId).maybeSingle();
  if (readErr) throw new Error('Không đọc được hồ sơ: '+readErr.message);
  if (!original) throw new Error('Không tìm thấy học sinh '+targetId+' trong bảng đang học');
  if (!String(original.trang_thai || '').toUpperCase().includes('NGHỈ'))
    throw new Error('Cần chuyển học sinh sang trạng thái nghỉ tạm thời và chốt ghi chú nợ trước khi lưu kho lâu dài');
  const {data:already,error:duplicateErr} = await supabase.from('hoc_sinh_nghi')
    .select('id').eq('ma_hs',targetId).limit(1);
  if (duplicateErr) throw new Error('Không đối chiếu được kho nghỉ: '+duplicateErr.message);
  if (already && already.length) throw new Error('Mã '+targetId+' đã có trong kho nghỉ. Không chuyển trùng hồ sơ.');
  const {id,...copy} = original;
  // Học sinh nghỉ từ trước khi bổ sung tính năng ngày nghỉ thì không tự gán sai ngày hôm nay.
  // Ngày nghỉ chỉ được ghi lúc bấm 'Xóa' -> nghỉ tạm thời.
  const newNote = String(copy.ghi_chu || '');
  const {data:inserted,error:insertErr} = await supabase.from('hoc_sinh_nghi')
    .insert({...copy, ghi_chu:newNote, trang_thai:'ĐÃ NGHỈ HỌC'}).select('ma_hs');
  if (insertErr || !inserted || inserted.length!==1) throw new Error('Chưa sao lưu được hồ sơ '+targetId+': '+(insertErr?.message||'không có xác nhận'));
  // Chỉ xóa HỒ SƠ khỏi hoc_sinh sau khi bản sao tại hoc_sinh_nghi đã được xác nhận.
  const {data:deleted,error:delErr} = await supabase.from('hoc_sinh')
    .delete().eq('ma_hs',targetId).select('ma_hs');
  if (delErr || !deleted || deleted.length!==1) throw new Error('Đã sao lưu nhưng chưa chuyển xong hồ sơ '+targetId+'; kiểm tra bản trùng: '+(delErr?.message||''));
  await revokeStudentSessions_(supabase,targetId);
  // Giữ cơ chế cũ: khi chuyển nghỉ lâu dài cũng không để lịch sử cá nhân trên các bảng đang học.
  await clearStudentDataFromDB_(supabase, targetId);
}
async function restoreArchivedOne_(supabase, studentId, className) {
  const targetId = formatStudentId(studentId);
  const cl = String(className || '').trim();
  if (!targetId || !cl || cl.length>80) throw new Error('Mã học sinh hoặc tên lớp không hợp lệ');
  const {data:archived,error:readErr} = await supabase.from('hoc_sinh_nghi')
    .select('*').eq('ma_hs',targetId).maybeSingle();
  if (readErr || !archived) throw new Error('Không tìm thấy hồ sơ kho nghỉ: '+(readErr?.message||targetId));
  const {data:found,error:checkErr} = await supabase.from('hoc_sinh')
    .select('id').eq('ma_hs',targetId).limit(1);
  if (checkErr) throw new Error(checkErr.message);
  if (found && found.length) throw new Error('Mã '+targetId+' đã có trong danh sách học. Không tạo trùng.');
  const {id,...rest}=archived;
  const m=cl.match(/\d+/);
  const row={...rest, lop:cl, truong_khoi: m ? 'Khối '+m[0] : rest.truong_khoi,
    trang_thai:'', ghi_chu:'', thang_bat_dau:''};
  const {data:created,error:addErr}=await supabase.from('hoc_sinh').insert(row).select('ma_hs');
  if (addErr || !created || created.length!==1) throw new Error('Chưa khôi phục được hồ sơ '+targetId+': '+(addErr?.message||''));
  const {data:deleted,error:delErr}=await supabase.from('hoc_sinh_nghi').delete()
    .eq('ma_hs',targetId).select('ma_hs');
  if (delErr || !deleted || deleted.length!==1) throw new Error('Đã chép vào lớp nhưng chưa xóa bản kho nghỉ. Cần kiểm tra trùng mã '+targetId);
  // Học sinh vào lớp lại như bắt đầu mới: không giữ ghi chú, nợ đã chốt hoặc mốc tháng cũ.
}
function parseFrozenDebt_(note) {
  const raw=String(note||'');
  const match=raw.match(/\[NỢ HP:\s*([^|\]]+)(?:\|\s*([^\]]*))?\]/);
  if (!match) return null;
  return {match:match[0], amount:Number(String(match[1]).replace(/\D/g,''))||0,
    detail:String(match[2]||'').trim()};
}
function removeArchivedDebtNote_(originalNote) {
  const note = String(originalNote || '');
  const plainDebtStart = /^\s*nợ\s*(?:học\s*phí|hp|tháng|tiền|:)\s*/i;
  const debtMonthPart = /^\s*tháng\s+\d{1,2}\s*\/\s*\d{4}\s*[:：]/i;
  const kept = [];
  let removed = false;
  let continuingDebt = false;
  for (const rawLine of note.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.replace(/\[NỢ HP:\s*[^\]]*\]/gi, () => {
      removed = true;
      return '';
    }).trim();
    if (plainDebtStart.test(line)) {
      removed = true;
      continuingDebt = true;
      // Các tháng nợ có thể viết chung một dòng; giữ nguyên ghi chú không liên quan.
      const parts = line.split(/\s*(?:[|;])\s*/);
      parts.slice(1).forEach(part => {
        if (part && !plainDebtStart.test(part) && !debtMonthPart.test(part)) kept.push(part);
      });
      continue;
    }
    if (continuingDebt && debtMonthPart.test(line)) {
      removed = true;
      continue;
    }
    if (line) kept.push(line);
    continuingDebt = false;
  }
  if (!removed) throw new Error('Hồ sơ không có ghi chú nợ cần xóa.');
  return kept.join('\n');
}
async function recordLeavePayment_(supabase, table, studentId, amount, user, paymentNote) {
  const targetId=formatStudentId(studentId);
  const money=Number(amount);
  if (!Number.isSafeInteger(money)||money<=0) throw new Error('Số tiền thu phải là số nguyên dương');
  const {data:stu,error:readErr}=await supabase.from(table).select('ghi_chu,trang_thai')
    .eq('ma_hs',targetId).maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!stu) return false;
  if (table==='hoc_sinh' && !String(stu.trang_thai||'').toUpperCase().includes('NGHỈ'))
    throw new Error('Học sinh chưa nghỉ, hãy dùng quy trình thu học phí bình thường');
  const originalNote=String(stu.ghi_chu||'');
  const debt=parseFrozenDebt_(originalNote);
  if (!debt || debt.amount<=0) throw new Error('Học sinh không có khoản nợ chốt khi nghỉ');
  if (money>debt.amount) throw new Error('Số tiền vượt quá số nợ còn lại');
  const remaining=debt.amount-money;
  const formatted=remaining.toLocaleString('vi-VN');
  const updatedDebt='[NỢ HP: '+formatted+' đ | '+(debt.detail||'Nợ đã chốt khi nghỉ')+']';
  const detail=String(paymentNote||'').replace(/[\r\n\[\]]/g,' ').trim().slice(0,200);
  const ledger='[THU SAU NGHỈ: '+getNowDateTimeVN()+' | '+money.toLocaleString('vi-VN')+' đ | '+String(user.name||user.username||'Admin').slice(0,60)+(detail?' | '+detail:'')+']';
  const base=originalNote.replace(debt.match,updatedDebt).trim();
  const dateLine=base.match(/(?:^|\n)(Nghỉ từ ngày \d{2}\/\d{2}\/\d{4})\s*$/i);
  const newNote=dateLine
    ? base.slice(0, dateLine.index).trim()+'\n'+ledger+'\n'+dateLine[1]
    : base+'\n'+ledger;
  let query=supabase.from(table).update({ghi_chu:newNote}).eq('ma_hs',targetId);
  query=stu.ghi_chu===null ? query.is('ghi_chu',null) : query.eq('ghi_chu',stu.ghi_chu);
  const {data:updated,error:writeErr}=await query.select('ma_hs');
  if (writeErr) throw new Error(writeErr.message);
  if (!updated || updated.length!==1) throw new Error('Ghi chú đã được sửa ở phiên khác; chưa ghi nhận khoản thu. Hãy tải lại.');
  return true;
}

async function getInitialData(supabase, token, focusStudentId = null) {
  const sess = await verifySessionToken_(supabase, token);
  if (!sess) throw new Error('Từ chối truy cập: cần phiên đăng nhập hợp lệ');
  const serverRole = String(sess.role || '').toUpperCase().trim();
  if (!['ADMIN', 'ASSISTANT', 'STUDENT', 'GUEST'].includes(serverRole)) {
    throw new Error('Vai trò truy cập không hợp lệ');
  }
  let focusedGuestId = null;
  if (serverRole === 'GUEST') {
    if (focusStudentId == null || !/^[0-9]{3}$/.test(formatStudentId(focusStudentId))) {
      throw new Error('Cần chọn học sinh để xem thông tin');
    }
    focusedGuestId = formatStudentId(focusStudentId);
  } else if (serverRole === 'STUDENT') {
    focusedGuestId = formatStudentId(sess.username);
    if (!/^[0-9]{3}$/.test(focusedGuestId)) throw new Error('Mã học sinh không hợp lệ');
  }
  const staffView = serverRole === 'ADMIN' || serverRole === 'ASSISTANT';

  // Lấy toàn bộ dữ liệu ở tất cả các bảng (không bị cắt ở 1.000 dòng)
  const [
    chData,
    hsData,
    ddData,
    hpData,
    cnxData,
    bvData,
    ldData,
    dktData,
    cpData,
    classData
  ] = await Promise.all([
    fetchAllRows(supabase, 'cau_hinh', 'id', true),
    fetchAllRows(supabase, 'hoc_sinh', 'id', true, focusedGuestId),
    fetchAllRows(supabase, 'diem_danh', 'id', true, focusedGuestId),
    fetchAllRows(supabase, 'hoc_phi', 'id', true, focusedGuestId),
    fetchAllRows(supabase, 'cong_no_xoa', 'id', true),
    fetchAllRows(supabase, 'bai_viet', 'id', false),
    staffView ? fetchAllRows(supabase, 'lich_day', null, true) : Promise.resolve([]),
    fetchAllRows(supabase, 'diem_kiem_tra', 'id', true, focusedGuestId),
    staffView ? fetchAllRows(supabase, 'chi_phi', 'id', true) : Promise.resolve([]),
    fetchAllRows(supabase, 'mrvy_lich_su_chuyen_lop', 'id', true, focusedGuestId)
  ]);
  if (focusedGuestId && (!hsData || hsData.length !== 1 || studentInactive_(hsData[0]))) {
    throw new Error('Không có thông tin học sinh hợp lệ để tra cứu');
  }
  // Kho nghỉ dài hạn - chỉ trả về cho Admin; không nhầm với danh sách nghỉ tạm thời.
  const archivedStudents = String(serverRole || '').toUpperCase() === 'ADMIN'
    ? (await readArchiveRows_(supabase)).map(mapArchiveStudent_) : [];

// Map dữ liệu chi phí trả về client
  const expenses = (cpData || []).map((r) => ({
    id: r.id,
    khoanChi: String(r.khoan_chi || '').trim(),
    noiDung: String(r.noi_dung || '').trim(),
    soTien: Number(r.so_tien) || 0,
    ngayChi: String(r.ngay_chi || '').trim(),
    ghiChu: String(r.ghi_chu || '').trim(),
    thang: String(r.thang || '').trim(),
    maHsDuocGioiThieu: String(r.ma_hs_duoc_gioi_thieu || '').trim(),
    loaiChi: String(r.loai_chi || '').trim() || (/^\d{1,6}$/.test(String(r.ma_hs_duoc_gioi_thieu || '').trim()) ? 'GIOI_THIEU' : 'KHAC')
  }));
  
  let avatarUrl = '';
  const customRates = [];
  (chData || []).forEach((r) => {
    const loai = String(r.loai || '').trim().toUpperCase();
    if (loai === 'AVATARURL' || loai === 'AVATAR') {
      avatarUrl = r.key || '';
    } else if (loai === 'GRADE' || loai === 'CLASS' || loai === 'STUDENT') {
      customRates.push({
        type: loai,
        key: String(r.key || '').trim().replace(/'/g, ''),
        month: String(r.thang || '').trim(),
        amount: Number(r.muc_gia) || 0
      });
    }
  });

  const students = (hsData || []).map((r, idx) => {
    let codeVal = String(r.ma_hs || '').trim().replace(/'/g, '');
    if (!codeVal) codeVal = ('000' + (idx + 1)).slice(-3);
    return {
      date: toStandardDateStr(r.thoi_gian),
      name: String(r.ho_va_ten || '').trim(),
      grade: String(r.truong_khoi || 'Khối 6').trim(),
      className: String(r.lop || '').trim(),
      phone: formatPhone(r.sdt_hs),
      passwordChanged: String(serverRole || '').toUpperCase() === 'ADMIN' ? Boolean(r.mat_khau_hash) : undefined,
      parentPhone: formatPhone(r.sdt_phu_huynh),
      parentName: String(r.ten_phu_huynh || '').trim(),
      parentRelation: String(r.quan_he_phu_huynh || '').trim(),
      id: codeVal,
      school: String(r.truong || '').trim(),
      note: String(r.ghi_chu || '').trim(),
      statusNghi: String(r.trang_thai || '').trim(),
      startMonth: String(r.thang_bat_dau || '').trim(),
      nguoi_gioi_thieu: String(r.nguoi_gioi_thieu || '').trim()
    };
  });

  // Trả về TOÀN BỘ tất cả các ngày điểm danh
  const attendance = [];
  (ddData || []).forEach((r) => {
    const dateStr = toStandardDateStr(r.ngay);
    if (dateStr) {
      attendance.push({
        date: dateStr,
        grade: String(r.lop_khoi || '').trim(),
        status: String(r.trang_thai || 'Có mặt').trim(),
        note: String(r.ghi_chu || '').trim(),
        studentId: formatStudentId(r.ma_hs)
      });
    }
  });

  const tuition = (hpData || []).map((r) => ({
    date: toStandardDateStr(r.ngay_thu),
    amount: Number(r.so_tien) || 0,
    method: String(r.hinh_thuc || 'Tiền mặt').trim(),
    month: String(r.thang || '').trim(),
    className: String(r.lop || '').trim(),
    note: String(r.ghi_chu || '').trim(),
    studentId: formatStudentId(r.ma_hs)
  }));

  const dismissedKeys = (cnxData || []).map((r) => String(r.item_key || '').trim()).filter(Boolean);

  const posts = (bvData || []).map((r) => ({
    id: r.ma_bai,
    date: r.ngay_dang,
    title: r.tieu_de,
    type: r.loai || 'Thông báo',
    content: r.noi_dung || '',
    link: r.link || '',
    author: r.nguoi_dang || 'Thầy Hoài Vy',
    grade: r.khoi || 'Tất cả khối',
    pdfData: r.file_pdf_data || ''
  }));

  const scheduleNote = { tkbData: {}, noteTruong: [], noteNha: [], customStats: [], seatingLayouts: {} };
  let wheelPrizes = [];
  (ldData || []).forEach((r) => {
    const key = String(r.key_type || '').trim();
    const val = String(r.content_json || '');
    if (val) {
      try {
        if (key === 'NOTE_TRUONG') scheduleNote.noteTruong = JSON.parse(val);
        else if (key === 'NOTE_NHA') scheduleNote.noteNha = JSON.parse(val);
        else if (key === 'TKB_DATA') scheduleNote.tkbData = JSON.parse(val);
        else if (key === 'CUSTOM_STATS') scheduleNote.customStats = JSON.parse(val);
        else if (key === 'SEATING_LAYOUTS') {
          const savedLayouts = JSON.parse(val);
          if (savedLayouts && typeof savedLayouts === 'object' && !Array.isArray(savedLayouts)) scheduleNote.seatingLayouts = savedLayouts;
        }
        else if (key === 'WHEEL_PRIZES') { const parsed = JSON.parse(val); if (Array.isArray(parsed)) wheelPrizes = parsed.filter(p => typeof p === 'string'); }
      } catch (e) {}
    }
  });

  const examScores = (dktData || []).map((r) => ({
    examId: String(r.ma_bai || '').trim(),
    examName: String(r.ten_bai || '').trim(),
    term: String(r.dot || 'Cả năm').trim(),
    examDate: String(r.ngay_kt || '').trim(),
    className: String(r.lop || '').trim(),
    studentId: formatStudentId(r.ma_hs),
    score: String(r.diem !== null && r.diem !== undefined ? r.diem : '').trim(),
    note: String(r.ghi_chu || '').trim(),
    published: r.cong_bo !== false
  }));

  return {
    serverRole,
    students,
    attendance,
    tuition,
    avatarUrl,
    customRates,
    dismissedKeys,
    posts,
    scheduleNote,
    examScores,
    expenses,
    archivedStudents,
    wheelPrizes,
    classTransitions:(classData||[]).map(r=>({id:r.id,studentId:formatStudentId(r.ma_hs),oldClass:String(r.lop_cu||''),newClass:String(r.lop_moi||''),oldGrade:String(r.khoi_cu||''),newGrade:String(r.khoi_moi||''),date:toStandardDateStr(r.ngay_chuyen)})),
    rateAudit:[],
    receiptAudit:[]
  };
}


// MRVY: chứng từ dùng quỹ dư phải được xác minh phía máy chủ theo mức học phí hiện có.
function mrvyMonthKey_(label) {
  const m = String(label || '').match(/(?:Tháng\s*)?(\d{1,2})\s*\/\s*(\d{4})/i);
  if (!m) return 0;
  const month=Number(m[1]),year=Number(m[2]);
  return month>=1 && month<=12 && year>=2000 && year<=2200 ? year*12+month : 0;
}
function mrvyReceiptMonths_(label) {
  const matches=[...String(label || '').matchAll(/(?:Tháng\s*)?(\d{1,2})\s*\/\s*(\d{4})/gi)];
  return matches.map(m=>mrvyMonthKey_(m[0])).filter(Boolean);
}
function mrvyExpectedFee_(stu, rates, monthKey) {
  const yy=Math.floor((monthKey-1)/12), mm=monthKey-yy*12;
  const matchingMonth=r=>mrvyMonthKey_(r.thang)===monthKey;
  const last=list=>list.length?Number(list[list.length-1].muc_gia)||0:null;
  if (/DOI|ĐỢI/i.test(String(stu.lop||''))) return 0;
  const person=last(rates.filter(r=>String(r.loai||'').toUpperCase()==='STUDENT' && formatStudentId(r.key)===formatStudentId(stu.ma_hs) && matchingMonth(r)));
  if(person!==null) return Math.max(0,person);
  const start=mrvyMonthKey_(stu.thang_bat_dau);
  if (!start || monthKey<start) return 0;
  const feeClass=mrvyClassAtMonth_(stu,monthKey);
  const cl=last(rates.filter(r=>String(r.loai||'').toUpperCase()==='CLASS' && String(r.key||'').trim().toUpperCase()===feeClass.className.toUpperCase() && matchingMonth(r)));
  if(cl!==null)return Math.max(0,cl);
  const grade=String(feeClass.grade||'').match(/(?:6|7|8|9|10|11|12)/)?.[0]||'';
  const gr=last(rates.filter(r=>String(r.loai||'').toUpperCase()==='GRADE' && String(r.key||'').includes(grade) && grade && matchingMonth(r)));
  return Math.max(0,gr||0);
}
// Class at the FIRST day of the billed month. Later moves never rewrite an earlier month's class.
// For months before the first recorded move, use that first move's OLD class/grade.
function mrvyClassAtMonth_(student, monthKey, movements) {
  const list = Array.isArray(movements) ? movements : (student?._classTransitions || []);
  if (!list.length) return {className:String(student?.lop || '').trim(), grade:String(student?.truong_khoi || '').trim()};
  const ordered = [...list].sort((a,b) => Number(a.id)-Number(b.id));
  let className = String(ordered[0].lop_cu || '').trim();
  let grade = String(ordered[0].khoi_cu || '').trim();
  const year=Math.floor((monthKey-1)/12), month=monthKey-year*12;
  const firstDay=year+'-'+String(month).padStart(2,'0')+'-01';
  for (const row of ordered) {
    if (String(row.ngay_chuyen || '').slice(0,10) <= firstDay) {
      className=String(row.lop_moi || '').trim();
      grade=String(row.khoi_moi || '').trim();
    }
  }
  return {className,grade};
}
async function mrvyLoadStudentMoves_(supabase, studentId) {
  const {data,error}=await supabase.from('mrvy_lich_su_chuyen_lop')
    .select('id,ma_hs,lop_cu,lop_moi,khoi_cu,khoi_moi,ngay_chuyen')
    .eq('ma_hs',formatStudentId(studentId)).order('id',{ascending:true});
  if(error)throw new Error('Không xác minh được lịch sử chuyển lớp: '+error.message);
  return data || [];
}
async function mrvyValidateReserveReceipt_(supabase, feeData) {
  const id=formatStudentId(feeData?.studentId);
  const targetKey=mrvyMonthKey_(feeData?.month);
  if (!id || !targetKey || mrvyReceiptMonths_(feeData?.month).length!==1) throw new Error('Tháng hoặc mã HS không hợp lệ để trích quỹ dư');
  const {data:stu,error:stuErr}=await supabase.from('hoc_sinh').select('*').eq('ma_hs',id).maybeSingle();
  if(stuErr || !stu || studentInactive_(stu)) throw new Error('Học sinh không còn đủ điều kiện lập phiếu quỹ dư');
  stu._classTransitions=await mrvyLoadStudentMoves_(supabase,id);
  const {data:rateRows,error:rateErr}=await supabase.from('cau_hinh').select('loai,key,thang,muc_gia,id').in('loai',['STUDENT','CLASS','GRADE']).order('id',{ascending:true});
  if(rateErr) throw new Error('Không đối chiếu được mức học phí: '+rateErr.message);
  const receipts=[];
  for (let i=0;;i+=1000){
    const {data,error}=await supabase.from('hoc_phi').select('id,ngay_thu,so_tien,hinh_thuc,thang').eq('ma_hs',id).order('id',{ascending:true}).range(i,i+999);
    if(error)throw new Error('Không đọc được lịch sử phiếu thu: '+error.message);
    receipts.push(...(data||[]));
    if(!data || data.length<1000)break;
  }
  const start=mrvyMonthKey_(stu.thang_bat_dau);
  const earliest=Math.max(2000*12+1,Math.min(start || targetKey-96,targetKey-24));
  let expectedBefore=0;
  for(let key=earliest;key<targetKey;key++)expectedBefore+=mrvyExpectedFee_(stu,rateRows||[],key);
  const targetExpected=mrvyExpectedFee_(stu,rateRows||[],targetKey);
  if(targetExpected<=0)throw new Error('Chưa có mức học phí hợp lệ cho tháng cần trích quỹ');
  const yyyy=Math.floor((targetKey-1)/12), month=targetKey-yyyy*12;
  const monthStart=yyyy+'-'+String(month).padStart(2,'0')+'-01';
  let priorCash=0,targetPaid=0;
  for(const rec of receipts){
    const keys=mrvyReceiptMonths_(rec.thang);
    const method=String(rec.hinh_thuc||'');
    const amt=Math.max(0,Number(rec.so_tien)||0);
    if((method==='Tiền mặt'||method==='Chuyển khoản') && String(rec.ngay_thu||'').slice(0,10)<monthStart && !keys.some(k=>k>=targetKey))priorCash+=amt;
    if(keys.includes(targetKey)) {
      if(keys.length!==1)throw new Error('Đã có phiếu thu gộp chứa tháng này; hãy đối chiếu thủ công để tránh trích quỹ trùng.');
      if(['Tiền mặt','Chuyển khoản','Quỹ còn dư'].includes(method))targetPaid+=amt;
      if(method==='Quỹ còn dư')throw new Error('Tháng này đã có phiếu thanh toán bằng quỹ dư; không tự lập phiếu thứ hai.');
    }
  }
  const available=Math.max(0,priorCash-expectedBefore), need=Math.max(0,targetExpected-targetPaid);
  const amount=Number(feeData?.amount);
  if(!Number.isSafeInteger(amount)||amount<=0||amount>available||amount>need){
    throw new Error('Số tiền trích quỹ vượt quỹ dư/tháng còn thiếu. Vui lòng tải lại dữ liệu trước khi lập phiếu.');
  }
  return {id,student:stu,amount};
}

// THĂNG NĂM HỌC: xét công nợ trên dữ liệu mới nhất trước khi xóa lịch sử.
// Giữ cùng nguyên tắc getStudentDebtDetails trong app: tổng tiền thực đóng
// (không tính phiếu Quỹ còn dư) trừ toàn bộ mức học phí phát sinh đến tháng hiện tại.
function mrvyPromotionDebt_(student, rates, receipts, targetKey) {
  const year=Math.floor((targetKey-1)/12);
  let earliest=(year-2)*12+1;
  for(const r of rates) {
    const key=mrvyMonthKey_(r.thang);
    if(key && key<earliest) earliest=key;
  }
  const first=mrvyMonthKey_(student.thang_bat_dau);
  if(first && first<earliest) earliest=first;
  let expected=0;
  for(let key=Math.max(2000*12+1,earliest);key<=targetKey;key++) {
    expected+=mrvyExpectedFee_(student,rates,key);
  }
  const cash=receipts.reduce((sum,r)=>{
    return sum+(['Tiền mặt','Chuyển khoản'].includes(String(r.hinh_thuc||''))
      ? (Number(r.so_tien)||0) : 0);
  },0);
  if(!Number.isSafeInteger(expected) || !Number.isSafeInteger(cash) || expected<0 || cash<0)
    throw new Error('Không thể xác minh được số tiền học phí để thăng lớp');
  return {expected,cash,debt:Math.max(0,expected-cash),reserve:Math.max(0,cash-expected)};
}

function mrvyPromotionWaiting_(value) {
  return /ĐỢI|\bDOI\b|TẠM/i.test(String(value||'').toUpperCase());
}

async function mrvyPromotionReceipts_(supabase,id) {
  const receipts=[];
  for(let offset=0;;offset+=1000){
    const {data,error}=await supabase.from('hoc_phi')
      .select('id,so_tien,hinh_thuc').eq('ma_hs',id)
      .order('id',{ascending:true}).range(offset,offset+999);
    if(error)throw new Error('Không đọc được phiếu thu của HS '+id+': '+error.message);
    receipts.push(...(data||[]));
    if(!data||data.length<1000)break;
  }
  return receipts;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  const { action, args = [] } = req.body || {};

  try {
    const supabase = getSupabase();

    if (action === 'createGuestSession') {
      const guestUser = { username: 'guest', name: 'Khách', role: 'GUEST' };
      const token = await createPersistentSession_(supabase, guestUser);
      return res.status(200).json({ result: { success: true, token, user: guestUser } });
    }

    switch (action) {
      case 'checkLogin': {
        const [username, password] = args;
        const u = String(username || '').trim();
        const p = String(password || '');
        const hashedInputPass = hashPassword_(p);

        // Giáo viên / Trợ giảng: giữ nguyên cách đăng nhập đang dùng.
        const accList = await fetchAllRows(supabase, 'tai_khoan', 'id', true);
        for (const acc of accList || []) {
          const sheetUser = String(acc.tai_khoan || '').trim();
          const sheetPass = String(acc.mat_khau || '').trim();
          const sheetName = acc.ho_ten;
          const sheetRole = String(acc.phan_quyen || 'STUDENT').toUpperCase().trim();
          if (sheetRole !== 'ADMIN' && sheetRole !== 'ASSISTANT') continue;
          // SĐT 10 số của HS không được đối chiếu 3 số cuối với ID Admin/Trợ giảng.
          const exactAdminUser = sheetUser.toLowerCase() === u.toLowerCase();
          const legacyShortId = !/^0\d{9}$/.test(u.replace(/\s/g,'')) &&
            formatStudentId(sheetUser) === formatStudentId(u);
          if (exactAdminUser || legacyShortId) {
            const isValid = hashedInputPass === sheetPass ||
              (sheetPass.length >= 16 && hashedInputPass.startsWith(sheetPass)) || p === sheetPass;
            if (!isValid) return res.json({ result: { success:false, message:'Mật khẩu không chính xác!' } });
            const userObj = {username:sheetUser, name:sheetName, role:sheetRole};
            const token = await createPersistentSession_(supabase,userObj);
            return res.json({result:{success:true,token,user:userObj}});
          }
        }

        // Học sinh: chỉ dùng SĐT chính chủ làm ID, không cho đăng nhập vòng bằng mã HS.
        const loginPhone = studentPhone_(u);
        if (!loginPhone || !/^0\d{9}$/.test(u.replace(/\s/g,''))) {
          return res.json({result:{success:false,message:'Học sinh đăng nhập bằng số điện thoại 10 số; tra cứu tên vẫn dùng như cũ.'}});
        }
        // Dữ liệu cũ có thể có SĐT thiếu số 0/định dạng không đồng nhất.
        // Chỉ đọc trên máy chủ, chuẩn hóa trước khi xác định đúng một tài khoản.
        const students = [];
        for (let offset=0;;offset+=1000) {
          const {data,error} = await supabase.from('hoc_sinh')
            .select('ma_hs,ho_va_ten,sdt_hs,mat_khau_hash,trang_thai,ghi_chu')
            .order('id',{ascending:true}).range(offset,offset+999);
          if (error) throw new Error('Không đọc được danh sách xác thực học sinh: '+error.message);
          students.push(...(data || []));
          if (!data || data.length<1000) break;
        }
        // LỌC HS NGHỈ TRƯỚC khi kiểm tra SĐT trùng (kể cả nghỉ ghi trong ghi_chu).
        const matching = students.filter(s => !studentInactive_(s) && studentPhone_(s.sdt_hs) === loginPhone);
        if (matching.length !== 1) {
          return res.json({result:{success:false,message: matching.length === 0 ? 'SĐT này không thuộc học sinh đang học. Hãy kiểm tra lại hoặc liên hệ giáo viên.' : 'SĐT bị trùng giữa các học sinh đang học, cần giáo viên kiểm tra trước khi đăng nhập.'}});
        }
        const stu = matching[0];
        if (!verifyStudentPassword_(p,stu.mat_khau_hash)) {
          return res.json({result:{success:false,message:'Mật khẩu không chính xác!'}});
        }
        const userObj = {username: formatStudentId(stu.ma_hs), name: String(stu.ho_va_ten || '').trim(), role:'STUDENT'};
        const token = await createPersistentSession_(supabase,userObj);
        return res.json({result:{success:true,token,user:userObj}});
      }

      case 'validateSession': {
        const [token] = args;
        const sess = await verifySessionToken_(supabase, token);
        if (!sess) return res.json({ result: { success: false } });
        return res.json({
          result: {
            success: true,
            user: { username: sess.username, name: sess.name, role: sess.role }
          }
        });
      }

      case 'logoutSession': {
        const [token] = args;
        if (typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)) {
          const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
          const { error } = await supabase.from('mrvy_sessions')
            .delete().eq('token_hash', tokenHash);
          if (error) throw new Error('Không thu hồi được phiên đăng nhập: ' + error.message);
        }
        return res.json({ result: { success: true } });
      }

      case 'changeUserPassword': {
        const [token, username, oldPassword, newPassword] = args;
        const session = await requireRole_(supabase, token, ['ADMIN', 'ASSISTANT', 'STUDENT']);
        const u = String(username || '').trim();
        const oldP = String(oldPassword || '').trim();
        const newP = String(newPassword || '').trim();
        const hashedOld = hashPassword_(oldP);
        if (session && String(session.role).toUpperCase() === 'STUDENT') {
          // Không tin username gửi từ client; ràng buộc theo mã HS nằm trong token.
          const studentId = formatStudentId(session.username);
          if (!newP || newP.length < 6 || newP.length > 128) {
            return res.json({result:{success:false,message:'Mật khẩu mới phải dài 6–128 ký tự.'}});
          }
          const {data:student,error:readErr}=await supabase.from('hoc_sinh')
            .select('ma_hs,mat_khau_hash,trang_thai,ghi_chu').eq('ma_hs',studentId).maybeSingle();
          if (readErr) throw new Error('Không đọc được mật khẩu học sinh: '+readErr.message);
          if (!student || studentInactive_(student))
            return res.json({result:{success:false,message:'Tài khoản học sinh đã nghỉ học không được đăng nhập.'}});
          if (!verifyStudentPassword_(oldP, student.mat_khau_hash))
            return res.json({result:{success:false,message:'Mật khẩu cũ không đúng!'}});
          const newHash = studentPasswordHash_(newP);
          const {data:saved,error:saveErr}=await supabase.from('hoc_sinh')
            .update({mat_khau_hash:newHash}).eq('ma_hs',studentId).select('ma_hs');
          if (saveErr || !saved || saved.length !== 1) throw new Error('Không lưu được mật khẩu học sinh: '+(saveErr?.message || 'Không xác nhận được bản ghi'));
          // Thu hồi các phiên cũ, giữ phiên đang đổi mật khẩu.
          const activeHash=crypto.createHash('sha256').update(String(token)).digest('hex');
          const {error:revokeErr}=await supabase.from('mrvy_sessions').delete()
            .eq('username',studentId).eq('role','STUDENT').neq('token_hash',activeHash);
          if (revokeErr) throw new Error('Đã đổi mật khẩu nhưng không thu hồi được phiên cũ: '+revokeErr.message);
          return res.json({result:{success:true,message:'Đã đổi mật khẩu học sinh thành công!'}});
        }

        if (u.toLowerCase() !== String(session.username || '').trim().toLowerCase()) {
          throw new Error('Chỉ được thay đổi mật khẩu của chính tài khoản đang đăng nhập');
        }
        const accList = await fetchAllRows(supabase, 'tai_khoan', 'id', true);
        for (const acc of accList || []) {
          const sheetUser = String(acc.tai_khoan).trim();
          const sheetPass = String(acc.mat_khau).trim();
          const sheetRole = String(acc.phan_quyen || 'STUDENT').toUpperCase().trim();

          if (formatStudentId(sheetUser) === formatStudentId(u) || sheetUser.toLowerCase() === u.toLowerCase()) {
            if (!['ADMIN', 'ASSISTANT'].includes(sheetRole)) {
              throw new Error('Đổi mật khẩu tài khoản này không được hỗ trợ bằng phiên hiện tại');
            }
            const isValidOld = oldP === sheetPass || hashedOld === sheetPass ||
              (sheetPass.length >= 16 && hashedOld.startsWith(sheetPass));

            if (!isValidOld) {
              return res.json({ result: { success: false, message: 'Mật khẩu cũ không đúng!' } });
            }

            const finalNewPass = sheetRole === 'ADMIN' || sheetRole === 'ASSISTANT' ? hashPassword_(newP) : newP;
            await supabase.from('tai_khoan').update({ mat_khau: finalNewPass }).eq('id', acc.id);
            return res.json({ result: { success: true, message: 'Đổi mật khẩu thành công!' } });
          }
        }

        throw new Error('Không tìm thấy tài khoản để đổi mật khẩu');
      }

      case 'resetStudentPassword': {
        const [token, studentId] = args;
        await requireRole_(supabase,token,['ADMIN']);
        const id=formatStudentId(studentId);
        const {data:student,error:lookupErr}=await supabase.from('hoc_sinh')
          .select('ma_hs,trang_thai,ghi_chu').eq('ma_hs',id).maybeSingle();
        if (lookupErr) throw new Error('Không kiểm tra được học sinh: '+lookupErr.message);
        if (!student) throw new Error('Không tìm thấy học sinh trong danh sách đang học.');
        if (studentInactive_(student)) throw new Error('Học sinh đã nghỉ học, không có tài khoản đăng nhập để đặt lại mật khẩu.');
        const {data,error}=await supabase.from('hoc_sinh')
          .update({mat_khau_hash:null}).eq('ma_hs',id).select('ma_hs');
        if (error || !data || data.length !== 1) throw new Error('Không đặt lại được mật khẩu học sinh: '+(error?.message || 'Không tìm thấy học sinh'));
        await revokeStudentSessions_(supabase,id);
        return res.json({result:{success:true,message:'Đã đặt lại mật khẩu mặc định 123.'}});
      }

      case 'getPublicStudentDirectory': {
        const avatarRequest = Promise.resolve(supabase.from('cau_hinh')
          .select('key').in('loai', ['AVATARURL', 'AVATAR'])
          .order('id', { ascending: false }).limit(10));
        const students = [];
        for (let offset = 0;;offset += 1000) {
          const {data,error} = await supabase.from('hoc_sinh')
            .select('ma_hs,ho_va_ten,truong_khoi,lop,trang_thai,ghi_chu')
            .order('id',{ascending:true}).range(offset,offset+999);
          if (error) throw new Error('Không tải được danh sách tra cứu: ' + error.message);
          if (!Array.isArray(data)) throw new Error('Danh sách tra cứu không hợp lệ');
          for (let i = 0; i < data.length; i++) {
            const row = data[i];
            if (studentInactive_(row)) continue;
            let code = String(row.ma_hs || '').trim().replace(/'/g,'');
            if (!code) code = ('000' + (offset+i+1)).slice(-3);
            students.push({
              id:code,
              name:String(row.ho_va_ten || '').trim(),
              grade:String(row.truong_khoi || 'Khối 6').trim(),
              className:String(row.lop || '').trim(),
              statusNghi:''
            });
          }
          if (data.length < 1000) break;
        }
        const { data: avatarRows, error: avatarErr } = await avatarRequest;
        const avatarUrl = !avatarErr && Array.isArray(avatarRows)
          ? String((avatarRows.find(row => typeof row.key === 'string' && row.key.length > 20) || {}).key || '')
          : '';
        res.setHeader('Cache-Control','no-store');
        return res.json({result:{students,avatarUrl}});
      }

      case 'searchPublicStudentsByPhone': {
        const [rawPhone] = args;
        const prefix = String(rawPhone || '').replace(/\D/g, '');
        if (!/^0\d{3,8}$/.test(prefix)) return res.json({result:[]});
        const rows = [];
        for (let offset = 0;; offset += 1000) {
          const { data, error } = await supabase.from('hoc_sinh')
            .select('ma_hs,ho_va_ten,truong_khoi,lop,sdt_hs,sdt_phu_huynh,trang_thai,ghi_chu')
            .order('id', { ascending: true }).range(offset, offset + 999);
          if (error) throw new Error('Không thể tìm học sinh: ' + error.message);
          for (const row of data || []) {
            if (studentInactive_(row)) continue;
            const phone = formatPhone(row.sdt_hs);
            const parentPhone = formatPhone(row.sdt_phu_huynh);
            if (!phone.startsWith(prefix) && !parentPhone.startsWith(prefix)) continue;
            rows.push({
              id: formatStudentId(row.ma_hs),
              name: String(row.ho_va_ten || '').trim(),
              grade: String(row.truong_khoi || 'Khối 6').trim(),
              className: String(row.lop || '').trim(),
              statusNghi: ''
            });
            if (rows.length >= 20) break;
          }
          if (rows.length >= 20 || !data || data.length < 1000) break;
        }
        res.setHeader('Cache-Control', 'no-store');
        return res.json({result:rows});
      }

      case 'getInitialData': {
        const [token, focusStudentId] = args;
        const data = await getInitialData(supabase, token, focusStudentId);
        return res.json({ result: data });
      }

      case 'saveStudent': {
        const [token, payload] = args;
        await requireRole_(supabase, token, ['ADMIN', 'ASSISTANT']);
        const list = Array.isArray(payload) ? payload : [payload];

        const { data: counterRow } = await supabase
          .from('tai_khoan')
          .select('id, bo_dem_ma_hs')
          .not('bo_dem_ma_hs', 'is', null)
          .limit(1)
          .single();

        let currentIdNum = counterRow && !isNaN(parseInt(counterRow.bo_dem_ma_hs, 10))
          ? parseInt(counterRow.bo_dem_ma_hs, 10)
          : 173;
        let nextIdNum = currentIdNum + 1;
        let finalAssignedId = currentIdNum;

        const todayStr = getTodayVN();
        const rowsToAdd = [];

        list.forEach((item) => {
          if (item && item.name) {
            if (nextIdNum > 999) nextIdNum = 1;
            const idStr = ('000' + nextIdNum).slice(-3);
            finalAssignedId = nextIdNum;
            nextIdNum++;

            rowsToAdd.push({
              thoi_gian: todayStr,
              ho_va_ten: item.name.trim(),
              truong_khoi: item.grade || '',
              lop: item.className || '',
              sdt_hs: formatPhone(item.phone),
              sdt_phu_huynh: formatPhone(item.parentPhone),
              ten_phu_huynh: String(item.parentName || '').trim(),
              quan_he_phu_huynh: String(item.parentRelation || '').trim(),
              ma_hs: idStr,
              truong: item.school || '',
              ghi_chu: item.note || '',
              trang_thai: '',
              thang_bat_dau: '',
              nguoi_gioi_thieu: String(item.nguoi_gioi_thieu || '').trim()
            });
          }
        });

        if (rowsToAdd.length > 0) {
          await supabase.from('hoc_sinh').insert(rowsToAdd);
          if (counterRow) {
            await supabase.from('tai_khoan').update({ bo_dem_ma_hs: finalAssignedId }).eq('id', counterRow.id);
          }
        }

        const data = await getInitialData(supabase, token);
        return res.json({ result: data });
      }

      case 'promoteWaitingStudents': {
        const [token,rawIds]=args;
        await requireRole_(supabase,token,['ADMIN']);
        if(!Array.isArray(rawIds)||rawIds.length===0||rawIds.length>500)
          throw new Error('Danh sách thăng năm học phải có 1–500 học sinh');
        const ids=[...new Set(rawIds.map(formatStudentId))];
        if(ids.some(id=>!/^[0-9]{3}$/.test(id)))throw new Error('Có mã học sinh không hợp lệ');
        const {data:students,error:stuErr}=await supabase.from('hoc_sinh')
          .select('ma_hs,ho_va_ten,truong_khoi,lop,trang_thai,ghi_chu,thang_bat_dau')
          .in('ma_hs',ids);
        if(stuErr)throw new Error('Không đọc được hồ sơ trước khi thăng: '+stuErr.message);
        const {data:rates,error:ratesErr}=await supabase.from('cau_hinh')
          .select('id,loai,key,thang,muc_gia')
          .in('loai',['STUDENT','CLASS','GRADE']).order('id',{ascending:true});
        if(ratesErr)throw new Error('Không kiểm tra được mức học phí: '+ratesErr.message);
        const vnParts=new Intl.DateTimeFormat('en-US',{
          timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'numeric'
        }).formatToParts(new Date());
        const year=Number(vnParts.find(p=>p.type==='year').value);
        const month=Number(vnParts.find(p=>p.type==='month').value);
        const targetKey=year*12+month;
        const allMoves=await fetchAllRows(supabase,'mrvy_lich_su_chuyen_lop','id',true);
        const movementsById=new Map();
        for(const m of allMoves){const id=formatStudentId(m.ma_hs);if(!movementsById.has(id))movementsById.set(id,[]);movementsById.get(id).push(m);}
        const byId=new Map((students||[]).map(s=>{s._classTransitions=movementsById.get(formatStudentId(s.ma_hs))||[];return [formatStudentId(s.ma_hs),s];}));
        const skipped=[],proof=[];
        for(const id of ids){
          const stu=byId.get(id);
          if(!stu){skipped.push({id,reason:'Không tìm thấy hồ sơ'});continue;}
          const grade=Number(String(stu.truong_khoi||'').match(/\d+/)?.[0]);
          if(studentInactive_(stu) || mrvyPromotionWaiting_(stu.lop) || mrvyPromotionWaiting_(stu.truong_khoi)) {
            skipped.push({id,reason:'Đã nghỉ hoặc đang ở lớp Đợi'});continue;
          }
          if(!Number.isInteger(grade)||grade<6||grade>12){
            skipped.push({id,reason:'Khối học không hợp lệ'});continue;
          }
          const receipts=await mrvyPromotionReceipts_(supabase,id);
          const balance=mrvyPromotionDebt_(stu,rates||[],receipts,targetKey);
          if(balance.debt>0){
            skipped.push({id,reason:'Còn nợ '+balance.debt.toLocaleString('vi-VN')+' đ; cần xử lý nghỉ/chốt nợ riêng'});
            continue;
          }
          proof.push({id,grade:stu.truong_khoi||'',className:stu.lop||'',cashTotal:balance.cash});
        }
        if(!proof.length)return res.json({result:{success:true,processed:0,graduated:0,skipped,data:null}});
        // Xóa và đổi lớp trong một giao dịch PostgreSQL. Nếu SQL chưa được cài,
        // thao tác sẽ báo lỗi, hoàn toàn không được fallback sang xóa từng bảng.
        const {data:atomic,error:atomicErr}=await supabase.rpc('mrvy_promote_waiting_atomic',{p_rows:proof});
        if(atomicErr)throw new Error('Không thực hiện được giao dịch thăng lớp: '+atomicErr.message);
        let cleanupWarning='';
        try {
          const cleanup=await clearClassHistoryAfterYearPromotion_(supabase,proof);
          if(cleanup.pending.length)cleanupWarning='Còn '+cleanup.pending.length+' học sinh chưa chuyển thành công sang lớp Đợi; lịch sử chuyển lớp của các em được giữ nguyên.';
        } catch(cleanupError) {
          cleanupWarning='Đã thực hiện thăng năm học, nhưng chưa xác nhận dọn sạch lịch sử chuyển lớp: '+cleanupError.message;
          console.error('MRVY class-transition cleanup after promotion:',cleanupError);
        }
        // A successful promotion must not be reported as a failed promotion because a later cleanup or reload failed.
        let snapshot=null;
        try { snapshot=await getInitialData(supabase,token); } catch(_reloadError) {}
        return res.json({result:{success:true,processed:Number(atomic?.processed||0),
          graduated:Number(atomic?.graduated||0),skipped,data:snapshot,cleanupWarning}});
      }

      case 'updateStudent': {
        const [token, studentData] = args;
        const actor=await requireRole_(supabase,token,['ADMIN','ASSISTANT']);
        if(!studentData || typeof studentData!=='object' || typeof studentData.expectedClass!=='string'
           || typeof studentData.expectedGrade!=='string') throw new Error('Vui lòng tải lại danh sách học sinh trước khi sửa.');
        const targetId=formatStudentId(studentData.id);
        const updatePayload={
          ho_va_ten:String(studentData.name||'').trim(),
          truong_khoi:String(studentData.grade||'').trim(),
          lop:String(studentData.className||'').trim(),
          sdt_hs:formatPhone(studentData.phone),
          sdt_phu_huynh:formatPhone(studentData.parentPhone),
          truong:String(studentData.school||''),
          ghi_chu:String(studentData.note||'')
        };
        if(Object.prototype.hasOwnProperty.call(studentData,'parentName'))updatePayload.ten_phu_huynh=String(studentData.parentName||'').trim();
        if(Object.prototype.hasOwnProperty.call(studentData,'parentRelation'))updatePayload.quan_he_phu_huynh=String(studentData.parentRelation||'').trim();
        if(studentData.isRestore){
          updatePayload.trang_thai='';updatePayload.ghi_chu='';updatePayload.thang_bat_dau='';
        }
        if(!targetId || !updatePayload.lop || !updatePayload.truong_khoi || !updatePayload.ho_va_ten)
          throw new Error('Thiếu thông tin học sinh, khối hoặc lớp.');
        const {data:written,error}=await supabase.rpc('mrvy_update_student_atomic',{
          p_id:targetId,p_expected_class:studentData.expectedClass,
          p_expected_grade:studentData.expectedGrade,p_changes:updatePayload,
          p_actor:String(actor.name||actor.username||'Admin')
        });
        if(error || !written)throw new Error('Không cập nhật được hồ sơ và lịch sử chuyển lớp: '+(error?.message||''));
        if(Object.prototype.hasOwnProperty.call(studentData,'nguoi_gioi_thieu')) {
          const rawReferrer=String(studentData.nguoi_gioi_thieu??'').trim();
          if(rawReferrer && !/^\d{1,3}$/.test(rawReferrer))
            throw new Error('Mã người giới thiệu phải là mã học sinh hợp lệ.');
          const referrerId=rawReferrer ? formatStudentId(rawReferrer) : '';
          const {data:updatedReferral,error:referralError}=await supabase.from('hoc_sinh')
            .update({nguoi_gioi_thieu:referrerId}).eq('ma_hs',targetId)
            .select('ma_hs,nguoi_gioi_thieu');
          if(referralError || !updatedReferral || updatedReferral.length!==1 ||
             String(updatedReferral[0].nguoi_gioi_thieu||'').trim()!==referrerId)
            throw new Error('Chưa lưu được người giới thiệu: '+(referralError?.message||'không xác nhận được dữ liệu đã ghi'));
        }
        if(!studentData.isRestore && studentInactive_({ghi_chu:updatePayload.ghi_chu}))await revokeStudentSessions_(supabase,targetId);
        if(mrvyPromotionWaiting_(updatePayload.lop))await clearStudentDataFromDB_(supabase,targetId);
        return res.json({result:await getInitialData(supabase,token)});
      }

      case 'updateStudentClass': {
        const [token, studentId, studentName, newClass, expectedClass, expectedGrade] = args;
        const actor=await requireRole_(supabase,token,['ADMIN','ASSISTANT']);
        const targetId=formatStudentId(studentId);
        if(!targetId || !String(newClass||'').trim() || typeof expectedClass!=='string' || typeof expectedGrade!=='string')
          throw new Error('Thông tin lớp cũ không hợp lệ; hãy tải lại dữ liệu trước khi chuyển.');
        const {data:written,error}=await supabase.rpc('mrvy_update_student_atomic',{
          p_id:targetId,p_expected_class:expectedClass,p_expected_grade:expectedGrade,
          p_changes:{lop:String(newClass).trim()},p_actor:String(actor.name||actor.username||'Admin')
        });
        if(error || !written)throw new Error('Không chuyển được lớp và lưu lịch sử: '+(error?.message||''));
        if(mrvyPromotionWaiting_(newClass))await clearStudentDataFromDB_(supabase,targetId);
        return res.json({result:await getInitialData(supabase,token)});
      }

      case 'deleteStudentFromSheet': {
        // "Xóa" trên danh sách: nghỉ tạm thời. Ghi nợ vào ghi chú TRƯỚC, sau đó xóa phiếu thu + điểm danh như bản gốc.
        const [token, studentId, debtSnapshot] = args;
        await requireRole_(supabase, token, ['ADMIN', 'ASSISTANT']);
        const targetId = formatStudentId(studentId);
        const {data:stu,error:readErr}=await supabase.from('hoc_sinh')
          .select('ma_hs,ghi_chu').eq('ma_hs',targetId).maybeSingle();
        if (readErr || !stu) throw new Error('Không tìm thấy học sinh: '+(readErr?.message||targetId));
        const note=withLeaveDate_(withDebtSnapshot_(stu.ghi_chu,debtSnapshot));
        const {data:updated,error:writeErr}=await supabase.from('hoc_sinh')
          .update({trang_thai:'ĐÃ NGHỈ HỌC', ghi_chu:note})
          .eq('ma_hs',targetId).select('ma_hs');
        if (writeErr || !updated || updated.length!==1) throw new Error('Không cập nhật được trạng thái nghỉ: '+(writeErr?.message||''));
        await revokeStudentSessions_(supabase,targetId);
        // GIỮ NGUYÊN LOGIC GỐC: xóa điểm danh, phiếu thu cá nhân và cấu hình mức học phí cá nhân.
        await clearStudentDataFromDB_(supabase, targetId);
        const data=await getInitialData(supabase,token);
        return res.json({result:data});
      }

      case 'restoreTemporaryStudent': {
        const [token, studentId, newClass] = args;
        await requireRole_(supabase, token, ['ADMIN', 'ASSISTANT']);
        const targetId=formatStudentId(studentId), cl=String(newClass||'').trim();
        if (!targetId || !cl || cl.length>80) throw new Error('Mã học sinh hoặc tên lớp không hợp lệ');
        const {data:stu,error:readErr}=await supabase.from('hoc_sinh')
          .select('ghi_chu,trang_thai').eq('ma_hs',targetId).maybeSingle();
        if (readErr || !stu) throw new Error('Không tìm thấy học sinh');
        if (!String(stu.trang_thai||'').toUpperCase().includes('NGHỈ')) throw new Error('Học sinh chưa ở trạng thái nghỉ');
        const match=cl.match(/\d+/);
        const updated={trang_thai:'', lop:cl, ghi_chu:'', thang_bat_dau:''};
        if (match) updated.truong_khoi='Khối '+match[0];
        const {data:rows,error:writeErr}=await supabase.from('hoc_sinh').update(updated)
          .eq('ma_hs',targetId).select('ma_hs');
        if (writeErr || !rows || rows.length!==1) throw new Error('Không khôi phục được học sinh: '+(writeErr?.message||''));
        return res.json({result:await getInitialData(supabase,token)});
      }

      case 'archiveStudent': {
        const [token,studentId]=args;
        await requireRole_(supabase,token,['ADMIN']);
        await archiveOneStudent_(supabase,studentId);
        return res.json({result:await getInitialData(supabase,token)});
      }

      case 'archiveMultipleStudents': {
        const [token,studentIds]=args;
        await requireRole_(supabase,token,['ADMIN']);
        const uniqueIds=[...new Set((Array.isArray(studentIds)?studentIds:[]).map(formatStudentId))].filter(Boolean);
        if (!uniqueIds.length || uniqueIds.length>100) throw new Error('Danh sách cần chuyển kho không hợp lệ');
        for (const id of uniqueIds) await archiveOneStudent_(supabase,id);
        return res.json({result:await getInitialData(supabase,token)});
      }

      case 'restoreArchivedStudent': {
        const [token,studentId,className]=args;
        await requireRole_(supabase,token,['ADMIN']);
        await restoreArchivedOne_(supabase,studentId,className);
        return res.json({result:await getInitialData(supabase,token)});
      }

      case 'deleteArchivedStudentsBulk': {
        const [token, snapshots, confirmation] = args;
        await requireRole_(supabase,token,['ADMIN']);
        if (String(confirmation || '').trim() !== 'XOA ALL')
          throw new Error('Phải nhập chính xác XOA ALL để xóa nhiều hồ sơ.');
        if (!Array.isArray(snapshots) || snapshots.length<1 || snapshots.length>500)
          throw new Error('Chỉ xóa 1–500 hồ sơ được chọn mỗi lần.');
        const ids = snapshots.map(x=>String(x?.id||'').trim());
        if (ids.some(x=>!/^[0-9]{3}$/.test(x)) || new Set(ids).size!==ids.length)
          throw new Error('Danh sách có mã học sinh không hợp lệ hoặc trùng nhau.');
        const rows = snapshots.map(x=>({
          id:String(x.id), name:String(x.name||''),note:String(x.note||''),
          archivedAt:String(x.archivedAt||''), acknowledged:x.acknowledged===true
        }));
        const {data,error} = await supabase.rpc('mrvy_delete_archived_bulk_atomic',{p_items:rows});
        if(error)throw new Error('Không xóa hàng loạt được: '+error.message);
        if(Number(data?.deleted)!==rows.length)throw new Error('Không xác nhận được kết quả xóa hàng loạt.');
        return res.json({result:{success:true,deletedCount:rows.length,deletedIds:ids}});
      }

      case 'deleteArchivedStudent': {
        const [token, rawStudentId, confirmation, acknowledgeDebt, expectedNote, expectedName] = args;
        await requireRole_(supabase,token,['ADMIN']);
        const studentId = formatStudentId(rawStudentId);
        if (!/^\d{3}$/.test(studentId) || String(confirmation || '').trim() !== 'XOA ' + studentId)
          throw new Error('Mã học sinh hoặc nội dung xác nhận xóa vĩnh viễn không hợp lệ.');
        // Chỉ xóa trong kho nghỉ; không đụng hoc_sinh, hoc_phi, diem_danh hay điểm kiểm tra.
        const {data:student,error:readError}=await supabase.from('hoc_sinh_nghi')
          .select('id,ma_hs,ho_va_ten,ghi_chu').eq('ma_hs',studentId).maybeSingle();
        if (readError) throw new Error('Không kiểm tra được hồ sơ kho nghỉ: '+readError.message);
        if (!student) throw new Error('Hồ sơ không còn trong kho nghỉ, hãy tải lại trang.');
        const serverNote=String(student.ghi_chu||'');
        if (serverNote.trim()!==String(expectedNote||'').trim() || String(student.ho_va_ten||'').trim()!==String(expectedName||'').trim())
          throw new Error('Hồ sơ hoặc ghi chú nợ đã thay đổi, hãy tải lại trước khi quyết định xóa.');
        const structured=parseFrozenDebt_(serverNote);
        const hasDebt=structured ? structured.amount>0 : /nợ\s*(?:học phí|hp|tháng|tiền|:)/i.test(serverNote);
        if (hasDebt && acknowledgeDebt!==true)
          throw new Error('Hồ sơ còn ghi chú nợ; Admin cần xác nhận đã đối chiếu và chấp nhận mất thông tin nợ.');
        let deleteQuery=supabase.from('hoc_sinh_nghi').delete().eq('id',student.id).eq('ma_hs',studentId)
          .eq('ho_va_ten',student.ho_va_ten);
        deleteQuery=student.ghi_chu===null ? deleteQuery.is('ghi_chu',null) : deleteQuery.eq('ghi_chu',student.ghi_chu);
        const {data:deleted,error:deleteError}=await deleteQuery.select('ma_hs');
        if (deleteError) throw new Error('Không xóa được hồ sơ kho nghỉ: '+deleteError.message);
        if (!deleted || deleted.length!==1) throw new Error('Chưa xóa vì hồ sơ đã đổi hoặc không xác nhận được đúng một dòng.');
        return res.json({result:{success:true,deletedStudentId:studentId}});
      }

      case 'updateArchivedStudent': {
        const [token,payload]=args;
        await requireRole_(supabase,token,['ADMIN']);
        const id=formatStudentId(payload?.id);
        if (!id) throw new Error('Mã học sinh không hợp lệ');
        // Không cho API sửa tay nợ hay lịch sử thu: trường ghi_chu không nằm trong payload.
        const updates={
          ho_va_ten:String(payload.name||'').trim(),
          truong_khoi:String(payload.grade||'').trim(),lop:String(payload.className||'').trim(),
          truong:String(payload.school||'').trim(),
          sdt_hs:formatPhone(payload.phone),sdt_phu_huynh:formatPhone(payload.parentPhone),
          ten_phu_huynh:String(payload.parentName||'').trim(),
          quan_he_phu_huynh:String(payload.parentRelation||'').trim(),
          nguoi_gioi_thieu:String(payload.nguoi_gioi_thieu||'').trim()
        };
        if (!updates.ho_va_ten) throw new Error('Tên học sinh không được trống');
        const {data:updated,error}=await supabase.from('hoc_sinh_nghi').update(updates)
          .eq('ma_hs',id).select('ma_hs');
        if (error || !updated || updated.length!==1) throw new Error('Không cập nhật được hồ sơ nghỉ: '+(error?.message||id));
        return res.json({result:await getInitialData(supabase,token)});
      }

      // MRVY: Chỉ ADMIN được xác nhận xóa ghi chú nợ đã chốt của học sinh nghỉ.
      // Không ghi hoc_phi, không đụng diem_danh, chi_phi hay hoa hồng.
      case 'clearLeaveDebtNote': {
        const [token, studentId, location] = args;
        await requireRole_(supabase, token, ['ADMIN']);
        const targetId = formatStudentId(studentId);
        const table = location === 'archived' ? 'hoc_sinh_nghi' :
                      location === 'temporary' ? 'hoc_sinh' : null;
        if (!targetId || !table) throw new Error('Mã học sinh hoặc nơi lưu hồ sơ không hợp lệ');
        const { data: stu, error: readErr } = await supabase.from(table)
          .select('ma_hs,ghi_chu,trang_thai').eq('ma_hs',targetId).maybeSingle();
        if (readErr || !stu) throw new Error('Không tìm thấy hồ sơ nghỉ: ' + (readErr?.message || targetId));
        if (table === 'hoc_sinh' && !/NGHỈ|NGHI/.test(String(stu.trang_thai || '').toUpperCase()))
          throw new Error('Chỉ được xóa ghi chú nợ cho học sinh đã nghỉ');
        const originalNote = String(stu.ghi_chu || '');
        const keepNote = table === 'hoc_sinh_nghi'
          ? removeArchivedDebtNote_(originalNote)
          : (() => {
              const debt = parseFrozenDebt_(originalNote);
              if (!debt) throw new Error('Hồ sơ không có ghi chú nợ đã chốt để xóa');
              const dateMatch = originalNote.match(/Nghỉ từ ngày\s+\d{2}\/\d{2}\/\d{4}/i);
              return dateMatch ? dateMatch[0].trim() : '';
            })();
        const { data: rows, error: writeErr } = await supabase.from(table)
          .update({ ghi_chu: keepNote })
          .eq('ma_hs', targetId).eq('ghi_chu', originalNote).select('ma_hs');
        if (writeErr) throw new Error('Không thể xóa ghi chú nợ: ' + writeErr.message);
        if (!rows || rows.length !== 1) throw new Error('Ghi chú vừa thay đổi ở phiên khác. Hãy tải lại rồi thử lại.');
        return res.json({ result: await getInitialData(supabase, token) });
      }

      case 'recordPostLeavePayment': {
        const [token,studentId,amount,note]=args;
        const user=await requireRole_(supabase,token,['ADMIN']);
        // Ghi vào ghi_chu hồ sơ nghỉ, không ghi hoc_phi, không cần bảng hoc_phi_sau_nghi.
        let recorded=await recordLeavePayment_(supabase,'hoc_sinh_nghi',studentId,amount,user,note);
        if (!recorded) recorded=await recordLeavePayment_(supabase,'hoc_sinh',studentId,amount,user,note);
        if (!recorded) throw new Error('Không tìm thấy học sinh nghỉ để ghi nhận thu nợ');
        return res.json({result:await getInitialData(supabase,token)});
      }

      case 'saveAttendance': {
        const [token, records] = args;
        await requireRole_(supabase, token, ['ADMIN', 'ASSISTANT']);
        if (Array.isArray(records) && records.length > 0) {
          const toDelete = [];
          const toUpsert = [];
          const firstMonthUpdates = {};

          records.forEach((r) => {
            const stdDate = toStandardDateStr(r.date);
            const stdId = formatStudentId(r.studentId);
            const status = String(r.status || '').trim();
            const note = String(r.note || '').trim();
            const grade = String(r.grade || '').trim();

            if (!stdDate || !stdId) return;

            if (status.toLowerCase() === 'xoa') {
              toDelete.push({ ngay: stdDate, ma_hs: stdId });
            } else {
              toUpsert.push({
                ngay: stdDate,
                lop_khoi: grade,
                trang_thai: status,
                ghi_chu: note,
                ma_hs: stdId
              });

              if (status === 'Có mặt' || status === 'Học bù') {
                const dParts = stdDate.split('-');
                if (dParts.length === 3) {
                  const monthStr = `Tháng ${parseInt(dParts[1], 10)}/${dParts[0]}`;
                  if (!firstMonthUpdates[stdId]) firstMonthUpdates[stdId] = monthStr;
                }
              }
            }
          });

          for (const del of toDelete) {
            const {error}=await supabase.from('diem_danh').delete().eq('ngay', del.ngay).eq('ma_hs', del.ma_hs);
            if(error)throw new Error('Không xóa được điểm danh: '+error.message);
          }

          if (toUpsert.length > 0) {
            const {error}=await supabase.from('diem_danh').upsert(toUpsert, { onConflict: 'ngay,ma_hs' });
            if(error)throw new Error('Không lưu được điểm danh: '+error.message);
          }

          const stuIdsToCheck = Object.keys(firstMonthUpdates);
          if (stuIdsToCheck.length > 0) {
            const { data: hsRows } = await supabase
              .from('hoc_sinh')
              .select('ma_hs, thang_bat_dau')
              .in('ma_hs', stuIdsToCheck);

            for (const row of hsRows || []) {
              if (!row.thang_bat_dau || String(row.thang_bat_dau).trim() === '') {
                await supabase
                  .from('hoc_sinh')
                  .update({ thang_bat_dau: firstMonthUpdates[row.ma_hs] })
                  .eq('ma_hs', row.ma_hs);
              }
            }
          }
        }

        const data = await getInitialData(supabase, token);
        return res.json({ result: data });
      }

      case 'getAttendanceByMonth': {
        const [token, monthStr, focusStudentId] = args;
        const session = await requireRole_(supabase, token, ['ADMIN', 'ASSISTANT', 'STUDENT', 'GUEST']);
        const role = String(session.role || '').toUpperCase();
        let requestedId = null;
        if (role === 'STUDENT') requestedId = formatStudentId(session.username);
        if (role === 'GUEST') {
          if (focusStudentId == null || !/^[0-9]{3}$/.test(formatStudentId(focusStudentId))) {
            throw new Error('Cần chọn học sinh để tra cứu điểm danh');
          }
          requestedId = formatStudentId(focusStudentId);
        }
        const ddData = await fetchAllRows(supabase, 'diem_danh', 'id', true, requestedId);
        const result = [];
        const targetMonth = String(monthStr || '').trim();

        (ddData || []).forEach((r) => {
          const dateStr = toStandardDateStr(r.ngay);
          if (!dateStr) return;
          const dParts = dateStr.split('-');
          if (dParts.length === 3) {
            const rowMonthStr = `Tháng ${parseInt(dParts[1], 10)}/${dParts[0]}`;
            if (!targetMonth || rowMonthStr === targetMonth) {
              result.push({
                date: dateStr,
                grade: String(r.lop_khoi || '').trim(),
                status: String(r.trang_thai || 'Có mặt').trim(),
                note: String(r.ghi_chu || '').trim(),
                studentId: formatStudentId(r.ma_hs)
              });
            }
          }
        });
        return res.json({ result });
      }

      case 'saveTuition': {
        const [token, feeData] = args;
        await requireRole_(supabase, token, ['ADMIN']);
        if(!feeData || typeof feeData!=='object') throw new Error('Phiếu thu không hợp lệ');
        const id=formatStudentId(feeData.studentId);
        const requestId=String(feeData.requestId||'');
        if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(requestId))
          throw new Error('Mã yêu cầu thu không hợp lệ. Hãy tải lại màn hình thu học phí.');
        const method=String(feeData.method||'');
        let amount=Number(feeData.amount);
        let note=String(feeData.note||'').trim();
        if(method==='Quỹ còn dư'){
          const {data:already,error:checkErr}=await supabase.from('mrvy_phieu_thu_yeu_cau')
            .select('phieu_id').eq('request_id',requestId).maybeSingle();
          if(checkErr)throw new Error('Không kiểm tra được yêu cầu lập phiếu: '+checkErr.message);
          if(!already){
            const checked=await mrvyValidateReserveReceipt_(supabase,feeData);
            amount=checked.amount;
          }
          note='Thanh toán bằng quỹ dư chuyển từ các tháng trước'+(note && !/quỹ dư/i.test(note)?' | '+note.slice(0,120):'');
        } else if(!['Tiền mặt','Chuyển khoản'].includes(method))throw new Error('Hình thức thu không hợp lệ');
        if(!Number.isSafeInteger(amount)||amount<=0)throw new Error('Số tiền thu không hợp lệ');
        const {data:saved,error:writeErr}=await supabase.rpc('mrvy_save_receipt_atomic',{
          p_request:requestId,p_student_id:id,p_amount:amount,p_method:method,
          p_month:String(feeData.month||'').trim(),p_class:String(feeData.className||'').trim(),p_note:note
        });
        if(writeErr || !saved)throw new Error('Phiếu thu chưa được xác nhận lưu: '+(writeErr?.message||''));
        return res.json({result:await getInitialData(supabase,token)});
      }

      case 'saveCustomTuitionRate': {
        const [token,type,key,month,amount] = args;
        const actor=await requireRole_(supabase,token,['ADMIN']);
        const upperType=String(type||'').trim().toUpperCase();
        const keyToSave=upperType==='STUDENT'?formatStudentId(key):String(key||'').trim();
        const {data:count,error}=await supabase.rpc('mrvy_save_rates_atomic',{
          p_type:upperType,p_keys:[keyToSave],p_month:String(month||'').trim(),
          p_amount:Number(amount),p_actor:String(actor.name||actor.username||'Admin')
        });
        if(error || count!==1)throw new Error('Không lưu được học phí: '+(error?.message||''));
        return res.json({result:await getInitialData(supabase,token)});
      }

      case 'saveCustomTuitionRatesBatch': {
        const [token,type,keys,month,amount]=args;
        const actor=await requireRole_(supabase,token,['ADMIN']);
        const upperType=String(type||'').trim().toUpperCase();
        if(!Array.isArray(keys)||!keys.length||keys.length>500)throw new Error('Danh sách học phí không hợp lệ');
        const safeKeys=[...new Set(keys.map(x=>upperType==='STUDENT'?formatStudentId(x):String(x||'').trim()))];
        const {data:count,error}=await supabase.rpc('mrvy_save_rates_atomic',{
          p_type:upperType,p_keys:safeKeys,p_month:String(month||'').trim(),
          p_amount:Number(amount),p_actor:String(actor.name||actor.username||'Admin')
        });
        if(error || count!==safeKeys.length)throw new Error('Chưa lưu đủ học phí của nhóm: '+(error?.message||''));
        return res.json({result:await getInitialData(supabase,token)});
      }

      case 'saveTeacherAvatar': {
        let token = null, avatarDataUrl = '';
        if (args.length === 1) {
          avatarDataUrl = args[0];
        } else {
          [token, avatarDataUrl] = args;
        }
        await requireRole_(supabase, token, ['ADMIN']);
        if (typeof avatarDataUrl !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/i.test(avatarDataUrl) || avatarDataUrl.length > 8000000) {
          throw new Error('Ảnh đại diện không hợp lệ');
        }
        const { data: existing, error: lookupErr } = await supabase.from('cau_hinh')
          .select('id,loai').in('loai', ['AVATARURL', 'AVATAR']);
        if (lookupErr) throw new Error('Không kiểm tra được ảnh đại diện: ' + lookupErr.message);
        if (existing && existing.length > 0) {
          const ids = existing.map(row => row.id);
          const { data: saved, error: updateErr } = await supabase.from('cau_hinh')
            .update({ key: avatarDataUrl }).in('id', ids).select('id');
          if (updateErr || !saved || saved.length !== ids.length) {
            throw new Error('Không cập nhật đủ ảnh đại diện: ' + (updateErr?.message || 'chưa xác nhận ghi'));
          }
        } else {
          const { data: saved, error: insertErr } = await supabase.from('cau_hinh')
            .insert({ loai: 'AVATARURL', key: avatarDataUrl, thang: '', muc_gia: 0 }).select('id');
          if (insertErr || !saved || saved.length !== 1) {
            throw new Error('Không tạo được ảnh đại diện: ' + (insertErr?.message || 'chưa xác nhận ghi'));
          }
        }
        const data = await getInitialData(supabase, token);
        if (data.avatarUrl !== avatarDataUrl) throw new Error('Ảnh chưa được xác nhận khi đọc lại từ Supabase');
        return res.json({ result: data });
      }

      case 'uploadFileToDrive': {
        const [token, base64Data] = args;
        await requireRole_(supabase, token, ['ADMIN', 'ASSISTANT']);
        return res.json({ result: base64Data });
      }

      case 'savePost': {
        const [token, postData] = args;
        await requireRole_(supabase, token, ['ADMIN', 'ASSISTANT']);
        const todayStr = getNowDateTimeVN();
        const postId = 'POST_' + Date.now();

        await supabase.from('bai_viet').insert({
          ma_bai: postId,
          ngay_dang: todayStr,
          tieu_de: postData.title || '',
          loai: postData.type || 'Thông báo',
          noi_dung: postData.content || '',
          link: postData.link || '',
          nguoi_dang: postData.author || 'Thầy Hoài Vy',
          khoi: postData.grade || 'Tất cả khối',
          file_pdf_data: postData.pdfData || ''
        });

        const data = await getInitialData(supabase, token);
        return res.json({ result: data });
      }

      case 'deletePost': {
        const [token, postId] = args;
        await requireRole_(supabase, token, ['ADMIN']);
        await supabase.from('bai_viet').delete().eq('ma_bai', String(postId).trim());
        const data = await getInitialData(supabase, token);
        return res.json({ result: data });
      }

      case 'saveClassSeating': {
        const [token, classNameInput, layout] = args;
        await requireRole_(supabase, token, ['ADMIN']);
        const className = String(classNameInput || '').trim();
        if (!className || className.length > 60 || ['__proto__', 'prototype', 'constructor'].includes(className)) {
          throw new Error('Lớp học không hợp lệ');
        }
        if (!layout || typeof layout !== 'object' || Array.isArray(layout)) throw new Error('Sơ đồ không hợp lệ');
        const colsGroup = Number(layout.colsGroup);
        const rowsCount = Number(layout.rowsCount);
        const seatsPerRow = Number(layout.seatsPerRow);
        if (![colsGroup, rowsCount, seatsPerRow].every(Number.isInteger) ||
            colsGroup < 1 || colsGroup > 40 || rowsCount < 1 || rowsCount > 50 ||
            seatsPerRow !== 1 || colsGroup * rowsCount > 2000) {
          throw new Error('Số hàng/cột của sơ đồ không hợp lệ');
        }
        const studentIds = Array.isArray(layout.studentIds) ? layout.studentIds.map(id => String(id || '').trim()) : [];
        if (studentIds.length > 2000 || studentIds.some(id => !id || id.length > 30) || new Set(studentIds).size !== studentIds.length) {
          throw new Error('Danh sách mã học sinh không hợp lệ');
        }
        const allowedIds = new Set(studentIds);
        const seatSlots = Array.isArray(layout.seatSlots) ? layout.seatSlots.map(id => id == null || id === '' ? null : String(id).trim()) : null;
        if (!seatSlots || seatSlots.length !== colsGroup * rowsCount ||
            seatSlots.some(id => id !== null && !allowedIds.has(id)) ||
            new Set(seatSlots.filter(Boolean)).size !== seatSlots.filter(Boolean).length) {
          throw new Error('Vị trí ghế không hợp lệ');
        }
        const safeLayout = {
          colsGroup, rowsCount, seatsPerRow, mode: 'full',
          placementMode: layout.placementMode === 'far' ? 'far' : 'near',
          studentIds, seatSlots
        };
        const { data: existing, error: readError } = await supabase.from('lich_day')
          .select('content_json').eq('key_type', 'SEATING_LAYOUTS').maybeSingle();
        if (readError) throw new Error('Không đọc được sơ đồ hiện tại: ' + readError.message);
        let saved = {};
        if (existing && existing.content_json) {
          try {
            const parsed = JSON.parse(existing.content_json);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) saved = parsed;
          } catch (_) { throw new Error('Dữ liệu sơ đồ đã lưu không hợp lệ, từ chối ghi đè'); }
        }
        const next = Object.assign(Object.create(null), saved);
        next[className] = safeLayout;
        const { error: writeError } = await supabase.from('lich_day').upsert({
          key_type: 'SEATING_LAYOUTS', content_json: JSON.stringify(next)
        }, { onConflict: 'key_type' });
        if (writeError) throw new Error('Không lưu được sơ đồ lớp: ' + writeError.message);
        return res.json({ result: { success: true } });
      }

      case 'saveLichDayAndNotes': {
        let [token, payload] = args;
        if (typeof token === 'object' && !payload) {
          payload = token;
          token = '';
        }
        await requireRole_(supabase, token, ['ADMIN', 'ASSISTANT']);
        if (payload) {
          const { error: writeError } = await supabase.from('lich_day').upsert([
            { key_type: 'TKB_DATA', content_json: JSON.stringify(payload.tkbData || {}) },
            { key_type: 'NOTE_TRUONG', content_json: JSON.stringify(payload.noteTruong || []) },
            { key_type: 'NOTE_NHA', content_json: JSON.stringify(payload.noteNha || []) },
            { key_type: 'CUSTOM_STATS', content_json: JSON.stringify(payload.customStats || []) }
          ], { onConflict: 'key_type' });
          if (writeError) throw new Error('Không lưu được lịch dạy: ' + writeError.message);
        }
        const data = await getInitialData(supabase, token);
        return res.json({ result: data });
      }


      case 'saveExamScores': {
        const [token, payload] = args;
        await requireRole_(supabase, token, ['ADMIN', 'ASSISTANT']);
        const list = Array.isArray(payload) ? payload : [];
        if (list.length > 0) {
          const rows = list.map((item) => ({
            ma_bai: String(item.examId || '').trim(),
            ten_bai: String(item.examName || '').trim(),
            dot: String(item.term || 'Cả năm').trim(),
            ngay_kt: String(item.examDate || '').trim(),
            lop: String(item.className || '').trim(),
            ma_hs: formatStudentId(item.studentId),
            diem: String(item.score !== undefined && item.score !== null ? item.score : '').trim(),
            ghi_chu: String(item.note || '').trim(),
            cong_bo: item.published !== false
          })).filter((r) => r.ma_bai && r.ma_hs);

          if (rows.length > 0) {
            await supabase.from('diem_kiem_tra').upsert(rows, { onConflict: 'ma_bai,ma_hs' });
          }
        }
        const data = await getInitialData(supabase, token);
        return res.json({ result: data });
      }

      case 'togglePublishExam': {
        const [token, examId, isPublished] = args;
        await requireRole_(supabase, token, ['ADMIN', 'ASSISTANT']);
        await supabase
          .from('diem_kiem_tra')
          .update({ cong_bo: Boolean(isPublished) })
          .eq('ma_bai', String(examId || '').trim());
        const data = await getInitialData(supabase, token);
        return res.json({ result: data });
      }


      // Chỉ ĐỌC tiền chi/hoa hồng trực tiếp từ Supabase. Không cập nhật, xóa hay ghi dữ liệu.
      case 'getExpensesSnapshot': {
        const [token] = args;
        await requireRole_(supabase, token, ['ADMIN']);
        const rows = [];
        const pageSize = 1000;
        for (let offset = 0; ; offset += pageSize) {
          const { data, error } = await supabase.from('chi_phi')
            .select('id,khoan_chi,noi_dung,so_tien,ngay_chi,ghi_chu,thang,ma_hs_duoc_gioi_thieu,loai_chi')
            .order('id', { ascending: true }).range(offset, offset + pageSize - 1);
          if (error) throw new Error('Không đọc được bảng chi_phi: ' + error.message);
          if (!Array.isArray(data)) throw new Error('Supabase không trả về dữ liệu chi_phi hợp lệ');
          rows.push(...data);
          if (data.length < pageSize) break;
        }
        return res.json({ result: { success: true, expenses: rows.map(r => ({
          id: r.id,
          khoanChi: String(r.khoan_chi || '').trim(),
          noiDung: String(r.noi_dung || '').trim(),
          soTien: Number(r.so_tien) || 0,
          ngayChi: String(r.ngay_chi || '').trim(),
          ghiChu: String(r.ghi_chu || '').trim(),
          thang: String(r.thang || '').trim(),
          maHsDuocGioiThieu: String(r.ma_hs_duoc_gioi_thieu || '').trim(),
          loaiChi: String(r.loai_chi || '').trim() || (/^\d{1,6}$/.test(String(r.ma_hs_duoc_gioi_thieu || '').trim()) ? 'GIOI_THIEU' : 'KHAC')
        })) } });
      }

      // Lưu tập trung qua API máy chủ; không gửi Supabase key xuống trình duyệt.
      case 'saveExpenses': {
        const [token, expenseList] = args;
        await requireRole_(supabase, token, ['ADMIN']);
        if (!Array.isArray(expenseList)) throw new Error('Danh sách khoản chi không hợp lệ');
        if (expenseList.length > 2000) throw new Error('Vượt quá giới hạn 2.000 khoản chi/lần lưu');

        for (const exp of expenseList) {
          if (!exp || typeof exp !== 'object') throw new Error('Dữ liệu khoản chi không hợp lệ');
          const money = Number(exp.soTien);
          if (!Number.isFinite(money) || money < 0) throw new Error('Số tiền chi không hợp lệ');
          const row = {
            khoan_chi: String(exp.khoanChi || '').trim(),
            noi_dung: String(exp.noiDung || '').trim(),
            so_tien: money,
            ngay_chi: exp.ngayChi || null,
            ghi_chu: String(exp.ghiChu || '').trim(),
            thang: String(exp.thang || '').trim(),
            ma_hs_duoc_gioi_thieu: String(exp.maHsDuocGioiThieu || '').trim(),
            loai_chi: exp.loaiChi === 'GIOI_THIEU' ? 'GIOI_THIEU' : 'KHAC'
          };
          if (!row.thang) throw new Error('Thiếu tháng của khoản chi');
          let query;
          if (exp.id !== undefined && exp.id !== null && !String(exp.id).startsWith('CUST_')) {
            query = supabase.from('chi_phi').update(row).eq('id', exp.id).select('id');
          } else {
            query = supabase.from('chi_phi').insert(row).select('id');
          }
          const { data, error } = await query;
          if (error) throw new Error('Không thể lưu khoản chi: ' + error.message);
          if (!data || data.length !== 1) throw new Error('Không xác nhận được bản ghi khoản chi đã lưu');
        }
        const saved = await fetchAllRows(supabase, 'chi_phi', 'id', true);
        return res.json({ result: { success: true, expenses: saved.map(r => ({
          id: r.id,
          khoanChi: String(r.khoan_chi || ''),
          noiDung: String(r.noi_dung || ''),
          soTien: Number(r.so_tien) || 0,
          ngayChi: String(r.ngay_chi || '').slice(0, 10),
          ghiChu: String(r.ghi_chu || ''),
          thang: String(r.thang || ''),
          maHsDuocGioiThieu: String(r.ma_hs_duoc_gioi_thieu || ''),
          loaiChi: String(r.loai_chi || 'KHAC')
        })) } });
      }

      case 'saveWheelPrizes': {
        const [token, payload] = args;
        await requireRole_(supabase, token, ['ADMIN']);
        if (!Array.isArray(payload) || payload.length < 1 || payload.length > 40 ||
            payload.some(p => typeof p !== 'string' || !p.trim() || p.trim().length > 80)) {
          throw new Error('Danh sách phần thưởng phải có 1–40 dòng, mỗi dòng tối đa 80 ký tự');
        }
        const prizes = payload.map(p => p.trim());
        const { error } = await supabase.from('lich_day').upsert({
          key_type: 'WHEEL_PRIZES', content_json: JSON.stringify(prizes)
        }, {onConflict: 'key_type'});
        if (error) throw new Error('Không thể lưu phần thưởng: ' + error.message);
        return res.json({result: {success: true, prizes}});
      }

      case 'unlinkReferralStudent': {
        const [token, rawReferredId, rawExpectedReferrer] = args;
        await requireRole_(supabase, token, ['ADMIN']);
        const referredId = formatStudentId(rawReferredId);
        const expectedReferrer = formatStudentId(rawExpectedReferrer);
        if (!/^\d{3}$/.test(referredId) || !/^\d{3}$/.test(expectedReferrer))
          throw new Error('Không đủ mã học sinh để gỡ liên kết giới thiệu');
        const { data, error } = await supabase.from('hoc_sinh')
          .update({ nguoi_gioi_thieu: '' })
          .eq('ma_hs', referredId).eq('nguoi_gioi_thieu', expectedReferrer)
          .select('ma_hs');
        if (error) throw new Error('Không gỡ được mã giới thiệu: ' + error.message);
        if (!data || data.length !== 1)
          throw new Error('Liên kết đã thay đổi hoặc học sinh không còn ở danh sách đang học. Tải lại và thử lại.');
        return res.json({ result: { success: true, unlinkedStudentId: referredId } });
      }

      case 'deleteExpense': {
        const [token, expenseId] = args;
        await requireRole_(supabase, token, ['ADMIN']);
        if (expenseId === undefined || expenseId === null || String(expenseId).startsWith('CUST_')) {
          throw new Error('ID khoản chi không hợp lệ');
        }
        const { data: expense, error: readError } = await supabase.from('chi_phi')
          .select('id,loai_chi,ma_hs_duoc_gioi_thieu').eq('id', expenseId).maybeSingle();
        if (readError || !expense) throw new Error('Không đọc được khoản chi cần xóa: ' + (readError?.message || expenseId));
        const referredId = String(expense.ma_hs_duoc_gioi_thieu || '').trim();
        const isReferral = /^\d{3}$/.test(referredId) &&
          (expense.loai_chi === 'GIOI_THIEU' || !expense.loai_chi);
        if (isReferral) {
          // Một giao dịch PostgreSQL: xóa đúng dòng chi + gỡ mã giới thiệu liên quan.
          // Nếu SQL chưa cài, không xóa riêng lẻ để tránh tự sinh lại dòng đã xóa.
          const { data, error } = await supabase.rpc('mrvy_delete_referral_expense_atomic', {
            p_expense_id: Number(expenseId)
          });
          if (error || !data || data.success !== true)
            throw new Error('Không thể xóa đồng bộ khoản thưởng: ' + (error?.message || 'SQL chưa xác nhận'));
          return res.json({ result: { success: true, unlinkedStudentId: data.unlinkedStudentId || null } });
        }
        const { data, error } = await supabase.from('chi_phi').delete().eq('id', expenseId).select('id');
        if (error) throw new Error('Không thể xóa khoản chi: ' + error.message);
        if (!data || data.length !== 1) throw new Error('Không tìm thấy khoản chi để xóa');
        return res.json({ result: { success: true } });
      }

      case 'deleteExamColumn': {
        const [token, examId] = args;
        await requireRole_(supabase, token, ['ADMIN', 'ASSISTANT']);
        await supabase
          .from('diem_kiem_tra')
          .delete()
          .eq('ma_bai', String(examId || '').trim());
        const data = await getInitialData(supabase, token);
        return res.json({ result: data });
      }
        
      default:
        return res.status(400).json({ error: `Hàm ${action} chưa được khai báo!` });
    }
  } catch (err) {
    return res.status(200).json({
      result: { success: false, message: err.message || String(err) },
      error: err.message || String(err)
    });
  }
}
