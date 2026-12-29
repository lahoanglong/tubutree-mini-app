import type { MealKit, MealKitPeople } from '@tubutree/shared-types';
import type { HttpClient } from '../http';

export const mealKitQueryKey = (people: MealKitPeople) => ['meal-kits', people] as const;

/** Thực đơn bữa cơm cho `people` người, đã dựng ở máy chủ. Cờ tắt hoặc khu Thực phẩm đóng thì máy chủ trả danh sách rỗng (API cũ trả 404): nơi gọi coi rỗng hay lỗi đều là "không có khối". */
export const fetchMealKits = (http: HttpClient, people: MealKitPeople) => http.get<MealKit[]>('/meal-kits', { query: { people } });
