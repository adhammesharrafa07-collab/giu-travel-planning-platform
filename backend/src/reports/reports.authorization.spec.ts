import { ROLES_KEY } from '../common/decorators/roles.decorator.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { AdminReportsController } from './admin-reports.controller.js';
import { ReportsController } from './reports.controller.js';

describe('report review authorization', () => {
  it('limits report listing, detail, and review routes to administrators', () => {
    for (const route of ['findAll', 'findOne', 'review'] as const) {
      expect(
        Reflect.getMetadata(ROLES_KEY, ReportsController.prototype[route]),
      ).toEqual([UserRole.ADMIN]);
    }
  });

  it('limits the admin reports controller to administrators', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminReportsController)).toEqual([
      UserRole.ADMIN,
    ]);
  });
});
