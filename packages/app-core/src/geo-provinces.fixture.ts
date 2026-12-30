/** Danh mục tỉnh Pancake (63 tên cũ, 34 mã), chụp 30/12 từ /geo/provinces. Chỉ dùng cho spec. Dạng "đuôi mã:tên". */
const RAW =
  '132:An Giang;129:Bà Rịa-Vũng Tàu;129:Bình Dương;128:Bình Phước;126:Bình Thuận;124:Bình Định;134:Bạc Liêu;102:Bắc Giang;110:Bắc Kạn;102:Bắc Ninh;130:Bến Tre;107:Cao Bằng;134:Cà Mau;133:Cần Thơ;124:Gia Lai;108:Hà Giang;106:Hà Nam;101:Hà Nội;118:Hà Tĩnh;112:Hòa Bình;105:Hưng Yên;104:Hải Dương;104:Hải Phòng;133:Hậu Giang;129:Hồ Chí Minh;123:Khánh Hòa;132:Kiên Giang;122:Kon Tum;114:Lai Châu;127:Long An;109:Lào Cai;126:Lâm Đồng;111:Lạng Sơn;106:Nam Định;117:Nghệ An;106:Ninh Bình;123:Ninh Thuận;112:Phú Thọ;125:Phú Yên;119:Quảng Bình;121:Quảng Nam;122:Quảng Ngãi;103:Quảng Ninh;119:Quảng Trị;133:Sóc Trăng;115:Sơn La;116:Thanh Hóa;105:Thái Bình;110:Thái Nguyên;120:Thừa Thiên Huế;131:Tiền Giang;130:Trà Vinh;108:Tuyên Quang;127:Tây Ninh;130:Vĩnh Long;112:Vĩnh Phúc;109:Yên Bái;113:Điện Biên;121:Đà Nẵng;125:Đắk Lắk;126:Đắk Nông;128:Đồng Nai;131:Đồng Tháp';

export const PANCAKE_PROVINCES: readonly { code: string; name: string }[] = RAW.split(';').map((row) => {
  const [code, name] = row.split(':') as [string, string];
  return { code: `84_VN${code}`, name };
});
