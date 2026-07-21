part of '../main.dart';

List<ApiModule> modulesFor(UserSession user) {
  final commonFirm = [
    serviceRequestsModule,
    onSiteModule,
    stockModule,
    transportModule,
    contactsModule,
    productsModule,
    companiesModule,
    tallyModule,
  ];
  switch (user.role) {
    case 'masterAdmin':
      return [
        inquiriesModule,
        firmsModule,
        serviceCentersModule,
        adminsModule,
        customersModule,
        masterTransactionsModule,
        resetAnyUserPasswordModule,
      ];
    case 'firmAdmin':
      return [
        ...commonFirm,
        employeesModule,
        engineersModule,
        billingModule,
        replacementStockModule,
        notificationsModule,
        deletionLogModule,
      ];
    case 'employee':
      return commonFirm;
    case 'customer':
      return [customerRequestsModule(user), preRmaModule];
    case 'service-center':
      return [serviceCenterRequestsModule, serviceCenterSerialModule];
    case 'engineer':
      return [engineerJobsModule];
    default:
      return [customerRequestsModule(user)];
  }
}

const serviceRequestsModule = ApiModule(
  title: 'Service Requests',
  shortTitle: 'Requests',
  description:
      'Create, inspect, edit, print, approve, and update in-store RMA jobs.',
  icon: Icons.assignment,
  listPath: '/api/employee/service-requests',
  titleFields: ['rmaCode', 'requesterInfo.name'],
  subtitleFields: ['requesterInfo.phone', 'createdAt'],
  chipFields: ['status', 'serviceType', 'overallServiceCharge'],
  createLabel: 'New Request',
  createFields: [
    FormFieldSpec('contactId', 'Customer / Dealer Contact'),
    FormFieldSpec('billReferenceNo', 'Bill Reference No'),
    FormFieldSpec(
      'servicedProducts',
      'Serviced Products JSON',
      multiline: true,
    ),
  ],
  createAction: ApiAction(
    label: 'Create Service Request',
    method: 'POST',
    path: '/api/employee/service-requests',
  ),
  editAction: ApiAction(
    label: 'Edit Request',
    method: 'PUT',
    path: '/api/employee/service-requests/{id}',
  ),
  actions: [
    ApiAction(
      label: 'View RMA Slip',
      method: 'GET',
      path: '',
      icon: Icons.picture_as_pdf,
      openUrlField: 'rmaSlipUrl',
    ),
    ApiAction(
      label: 'View Final Challan',
      method: 'GET',
      path: '',
      icon: Icons.receipt_long,
      openUrlField: 'finalChallanUrl',
    ),
    ApiAction(
      label: 'Send OTP',
      method: 'POST',
      path: '/api/employee/service-requests/{id}/send-otp',
      icon: Icons.password,
      bodyTemplate: {'serialNumbers': []},
    ),
    ApiAction(
      label: 'Batch Status Update',
      method: 'POST',
      path: '/api/employee/service-requests/{id}/batch-status-update',
      icon: Icons.update,
      bodyTemplate: {
        'serialNumbers': [],
        'status': 'in_house_repair',
        'otp': '',
        'details': {},
      },
    ),
    ApiAction(
      label: 'Resend Notification',
      method: 'POST',
      path: '/api/employee/service-requests/{id}/resend-notification',
      icon: Icons.send,
      bodyTemplate: {},
    ),
    ApiAction(
      label: 'Delete',
      method: 'DELETE',
      path: '/api/firm-admin/service-requests/{id}',
      icon: Icons.delete,
      bodyFields: [],
    ),
  ],
);

const onSiteModule = ApiModule(
  title: 'On-Site Service',
  shortTitle: 'On-Site',
  description:
      'Manage field service tickets, assignments, OTP closure, and escalations.',
  icon: Icons.home_repair_service,
  listPath: '/api/on-site/requests',
  titleFields: ['ticketId', 'customerName', 'name'],
  subtitleFields: ['phone', 'address'],
  chipFields: ['status', 'priority', 'assignedEngineer.name'],
  createLabel: 'New On-Site Request',
  createFields: [
    FormFieldSpec('customerName', 'Customer Name'),
    FormFieldSpec('phone', 'Phone'),
    FormFieldSpec('address', 'Address', multiline: true),
    FormFieldSpec('problemDescription', 'Problem Description', multiline: true),
  ],
  createAction: ApiAction(
    label: 'Create On-Site Request',
    method: 'POST',
    path: '/api/on-site/requests',
  ),
  editAction: ApiAction(
    label: 'Edit On-Site Request',
    method: 'PUT',
    path: '/api/on-site/requests/{_id}',
  ),
  actions: [
    ApiAction(
      label: 'Assign Engineer',
      method: 'POST',
      path: '/api/on-site/requests/{_id}/assign',
      icon: Icons.engineering,
      bodyTemplate: {'engineerId': ''},
    ),
    ApiAction(
      label: 'Update Status',
      method: 'PATCH',
      path: '/api/on-site/requests/{_id}/status',
      icon: Icons.update,
      bodyTemplate: {'status': 'in_progress', 'notes': ''},
    ),
    ApiAction(
      label: 'Send Close OTP',
      method: 'POST',
      path: '/api/on-site/requests/{_id}/otp',
      icon: Icons.password,
      bodyTemplate: {},
    ),
    ApiAction(
      label: 'Close Job',
      method: 'POST',
      path: '/api/on-site/requests/{_id}/close',
      icon: Icons.task_alt,
      bodyTemplate: {'otp': '', 'resolution': '', 'charge': 0},
    ),
    ApiAction(
      label: 'Escalate',
      method: 'POST',
      path: '/api/on-site/requests/{_id}/escalate',
      icon: Icons.priority_high,
      bodyTemplate: {'reason': ''},
    ),
  ],
);

const contactsModule = ApiModule(
  title: 'Contacts',
  shortTitle: 'Contacts',
  description: 'Dealers and customers used while creating service requests.',
  icon: Icons.contacts,
  listPath: '/api/firm-admin/contacts',
  titleFields: ['name'],
  subtitleFields: ['phone', 'email'],
  chipFields: ['type', 'city'],
  createLabel: 'Add Contact',
  createFields: [
    FormFieldSpec('name', 'Name'),
    FormFieldSpec('phone', 'Phone'),
    FormFieldSpec('email', 'Email'),
    FormFieldSpec('type', 'Type', defaultValue: 'customer'),
    FormFieldSpec('address', 'Address', multiline: true),
  ],
  createAction: ApiAction(
    label: 'Create Contact',
    method: 'POST',
    path: '/api/firm-admin/contacts',
  ),
  editAction: ApiAction(
    label: 'Edit Contact',
    method: 'PUT',
    path: '/api/firm-admin/contacts',
  ),
);

const productsModule = ApiModule(
  title: 'Products',
  shortTitle: 'Products',
  description: 'Product catalogue with model and company mapping.',
  icon: Icons.inventory_2,
  listPath: '/api/firm-admin/products',
  titleFields: ['name', 'productName'],
  subtitleFields: ['modelNo', 'model'],
  chipFields: ['companyName', 'category'],
  createLabel: 'Add Product',
  createFields: [
    FormFieldSpec('name', 'Product Name'),
    FormFieldSpec('modelNo', 'Model No'),
    FormFieldSpec('companyId', 'Company ID'),
    FormFieldSpec('category', 'Category'),
  ],
  createAction: ApiAction(
    label: 'Create Product',
    method: 'POST',
    path: '/api/firm-admin/products',
  ),
  editAction: ApiAction(
    label: 'Edit Product',
    method: 'PUT',
    path: '/api/firm-admin/products/{id}',
  ),
);

const companiesModule = ApiModule(
  title: 'Companies',
  shortTitle: 'Companies',
  description: 'Brands, manufacturers, and shared status details.',
  icon: Icons.apartment,
  listPath: '/api/firm-admin/companies',
  titleFields: ['name'],
  subtitleFields: ['email', 'phone'],
  chipFields: ['website'],
  createLabel: 'Add Company',
  createFields: [
    FormFieldSpec('name', 'Company Name'),
    FormFieldSpec('email', 'Email'),
    FormFieldSpec('phone', 'Phone'),
    FormFieldSpec('website', 'Website'),
    FormFieldSpec('address', 'Address', multiline: true),
  ],
  createAction: ApiAction(
    label: 'Create Company',
    method: 'POST',
    path: '/api/firm-admin/companies',
  ),
  editAction: ApiAction(
    label: 'Edit Company',
    method: 'PUT',
    path: '/api/firm-admin/companies/{id}',
  ),
  actions: [
    ApiAction(
      label: 'Update Common Details',
      method: 'POST',
      path: '/api/firm-admin/companies/{id}/common-details',
      icon: Icons.tune,
      bodyTemplate: {'status': 'in_house_repair', 'details': {}},
    ),
  ],
);

const employeesModule = ApiModule(
  title: 'Employees',
  shortTitle: 'Employees',
  description: 'Firm staff accounts and access status.',
  icon: Icons.badge,
  listPath: '/api/firm-admin/employees',
  titleFields: ['name'],
  subtitleFields: ['email', 'phone'],
  chipFields: ['status', 'role'],
  createLabel: 'Add Employee',
  createFields: [
    FormFieldSpec('name', 'Name'),
    FormFieldSpec('email', 'Email'),
    FormFieldSpec('phone', 'Phone'),
    FormFieldSpec('password', 'Password'),
  ],
  createAction: ApiAction(
    label: 'Create Employee',
    method: 'POST',
    path: '/api/firm-admin/employees',
  ),
  editAction: ApiAction(
    label: 'Edit Employee',
    method: 'PUT',
    path: '/api/firm-admin/employees/{id}',
  ),
  actions: [
    ApiAction(
      label: 'Set Status',
      method: 'PATCH',
      path: '/api/firm-admin/employees/{id}/status',
      icon: Icons.toggle_on,
      bodyTemplate: {'status': 'active'},
    ),
    ApiAction(
      label: 'Change Password',
      method: 'PATCH',
      path: '/api/firm-admin/employees/{id}/password',
      icon: Icons.lock_reset,
      bodyTemplate: {'password': ''},
    ),
  ],
);

const engineersModule = ApiModule(
  title: 'Engineers',
  shortTitle: 'Engineers',
  description: 'Field engineer accounts, area, and active status.',
  icon: Icons.engineering,
  listPath: '/api/firm-admin/engineers',
  titleFields: ['name'],
  subtitleFields: ['phone', 'area'],
  chipFields: ['status', 'pincode'],
  createLabel: 'Add Engineer',
  createFields: [
    FormFieldSpec('name', 'Name'),
    FormFieldSpec('phone', 'Phone'),
    FormFieldSpec('email', 'Email'),
    FormFieldSpec('password', 'Password'),
    FormFieldSpec('address', 'Address'),
    FormFieldSpec('area', 'Area'),
    FormFieldSpec('pincode', 'Pincode'),
  ],
  createAction: ApiAction(
    label: 'Create Engineer',
    method: 'POST',
    path: '/api/firm-admin/engineers',
  ),
  editAction: ApiAction(
    label: 'Edit Engineer',
    method: 'PUT',
    path: '/api/firm-admin/engineers/{id}',
  ),
  actions: [
    ApiAction(
      label: 'Set Status',
      method: 'PATCH',
      path: '/api/firm-admin/engineers/{id}/status',
      icon: Icons.toggle_on,
      bodyTemplate: {'status': 'active'},
    ),
    ApiAction(
      label: 'Delete',
      method: 'DELETE',
      path: '/api/firm-admin/engineers/{id}',
      icon: Icons.delete,
      bodyFields: [],
    ),
  ],
);

const stockModule = ApiModule(
  title: 'Stock',
  shortTitle: 'Stock',
  description: 'In-stock and sent-for-service inventory snapshots.',
  icon: Icons.warehouse,
  listPath: '/api/stock',
  titleFields: ['serialNumber', 'productName'],
  subtitleFields: ['modelNo', 'companyName'],
  chipFields: ['status'],
);
const transportModule = ApiModule(
  title: 'Transport Challans',
  shortTitle: 'Challans',
  description:
      'Create, receive, regenerate, and track service-center challans.',
  icon: Icons.local_shipping,
  listPath: '/api/firm-admin/transport-challans',
  titleFields: ['challanNo', 'challanNumber'],
  subtitleFields: ['serviceCenter.name', 'createdAt'],
  chipFields: ['status', 'direction'],
  createLabel: 'New Challan',
  createFields: [
    FormFieldSpec('serviceCenterId', 'Service Center ID'),
    FormFieldSpec('items', 'Items JSON', multiline: true),
  ],
  createAction: ApiAction(
    label: 'Create Challan',
    method: 'POST',
    path: '/api/firm-admin/transport-challans',
  ),
  editAction: ApiAction(
    label: 'Edit Challan',
    method: 'PUT',
    path: '/api/firm-admin/transport-challans/{_id}',
  ),
  actions: [
    ApiAction(
      label: 'View PDF',
      method: 'GET',
      path: '',
      icon: Icons.picture_as_pdf,
      openUrlField: 'pdfUrl',
    ),
    ApiAction(
      label: 'Regenerate PDF',
      method: 'POST',
      path: '/api/firm-admin/transport-challans/{_id}/regenerate-pdf',
      icon: Icons.picture_as_pdf,
      bodyTemplate: {},
    ),
    ApiAction(
      label: 'Receive Items',
      method: 'POST',
      path: '/api/firm-admin/transport-challans/receive',
      icon: Icons.move_to_inbox,
      bodyTemplate: {'challanId': '', 'items': []},
    ),
  ],
);
const tallyModule = ApiModule(
  title: 'Tally Billing',
  shortTitle: 'Tally',
  description: 'Search billing records from connected Tally collections.',
  icon: Icons.receipt,
  listPath: '/api/tally/billing-data?q={query}',
  defaultQuery: 'abc',
  queryLabel: 'Search at least 3 characters',
  titleFields: ['partyName', 'invoiceNo'],
  subtitleFields: ['date', 'amount'],
  chipFields: ['collection'],
);
const billingModule = ApiModule(
  title: 'Billing & History',
  shortTitle: 'Billing',
  description: 'Firm transactions and subscription payment history.',
  icon: Icons.payments,
  listPath: '/api/firm-admin/transactions',
  titleFields: ['description', 'type'],
  subtitleFields: ['createdAt'],
  chipFields: ['amount', 'status'],
);
const deletionLogModule = ApiModule(
  title: 'Deletion Log',
  shortTitle: 'Deleted',
  description: 'Audit trail of deleted firm records.',
  icon: Icons.history,
  listPath: '/api/firm-admin/deleted-logs',
  titleFields: ['entityType', 'deletedBy'],
  subtitleFields: ['deletedAt'],
  chipFields: ['reason'],
);
const replacementStockModule = ApiModule(
  title: 'Replacement Stock',
  shortTitle: 'Replace',
  description: 'Replacement inventory used in service status updates.',
  icon: Icons.swap_horiz,
  listPath: '/api/firm-admin/replacement-stock',
  titleFields: ['serialNumber', 'productName'],
  subtitleFields: ['modelNo'],
  chipFields: ['status'],
  createFields: [
    FormFieldSpec('productName', 'Product Name'),
    FormFieldSpec('modelNo', 'Model No'),
    FormFieldSpec('serialNumber', 'Serial Number'),
  ],
  createAction: ApiAction(
    label: 'Create Replacement Stock',
    method: 'POST',
    path: '/api/firm-admin/replacement-stock',
  ),
  editAction: ApiAction(
    label: 'Edit Replacement Stock',
    method: 'PUT',
    path: '/api/firm-admin/replacement-stock/{id}',
  ),
);
const notificationsModule = ApiModule(
  title: 'Notifications',
  shortTitle: 'Alerts',
  description: 'Firm notifications from master admin and system events.',
  icon: Icons.notifications,
  listPath: '/api/firm-admin/notifications',
  titleFields: ['message', 'title'],
  subtitleFields: ['createdAt'],
  chipFields: ['read', 'type'],
  actions: [
    ApiAction(
      label: 'Mark Read',
      method: 'PATCH',
      path: '/api/firm-admin/notifications',
      icon: Icons.mark_email_read,
      bodyTemplate: {'id': ''},
    ),
  ],
);

const inquiriesModule = ApiModule(
  title: 'Inquiries',
  shortTitle: 'Inquiries',
  description: 'Registration requests waiting for master-admin review.',
  icon: Icons.inbox,
  listPath: '/api/master-admin/inquiries',
  titleFields: ['firmName', 'name'],
  subtitleFields: ['adminEmail', 'phone'],
  chipFields: ['status', 'role'],
  actions: [
    ApiAction(
      label: 'Approve Registration',
      method: 'POST',
      path: '/api/master-admin/approve-registration',
      icon: Icons.verified,
      bodyTemplate: {'inquiryId': '', 'password': ''},
    ),
    ApiAction(
      label: 'Set Inquiry Status',
      method: 'PATCH',
      path: '/api/master-admin/inquiries',
      icon: Icons.update,
      bodyTemplate: {'id': '', 'status': 'contacted'},
    ),
  ],
);
const firmsModule = ApiModule(
  title: 'Firms',
  shortTitle: 'Firms',
  description: 'Distributor firms, subscriptions, and monthly limits.',
  icon: Icons.business,
  listPath: '/api/master-admin/firms',
  titleFields: ['name'],
  subtitleFields: ['email', 'phone'],
  chipFields: ['subscriptionTier', 'status'],
  editAction: ApiAction(
    label: 'Edit Firm',
    method: 'PUT',
    path: '/api/master-admin/firms/{id}',
  ),
  createFields: [
    FormFieldSpec('name', 'Firm Name'),
    FormFieldSpec('email', 'Email'),
    FormFieldSpec('phone', 'Phone'),
    FormFieldSpec('address', 'Address'),
  ],
  actions: [
    ApiAction(
      label: 'Manage Subscription',
      method: 'PATCH',
      path: '/api/master-admin/firms/{id}/subscription',
      icon: Icons.workspace_premium,
      bodyTemplate: {
        'subscriptionTier': 'advanced',
        'subscriptionExpiryDate': '',
        'monthlyRequestLimit': 0,
      },
    ),
    ApiAction(
      label: 'Send Notification',
      method: 'POST',
      path: '/api/master-admin/notifications',
      icon: Icons.notifications,
      bodyTemplate: {'firmId': '', 'message': ''},
    ),
  ],
);
const serviceCentersModule = ApiModule(
  title: 'Service Centers',
  shortTitle: 'Centers',
  description: 'Service-center partner accounts.',
  icon: Icons.precision_manufacturing,
  listPath: '/api/master-admin/service-centers',
  titleFields: ['name'],
  subtitleFields: ['email', 'phone'],
  chipFields: ['status'],
);
const adminsModule = ApiModule(
  title: 'Firm Admins',
  shortTitle: 'Admins',
  description: 'Firm administrator accounts.',
  icon: Icons.admin_panel_settings,
  listPath: '/api/master-admin/admins',
  titleFields: ['name'],
  subtitleFields: ['email', 'phone'],
  chipFields: ['status', 'firmName'],
  editAction: ApiAction(
    label: 'Edit Admin',
    method: 'PUT',
    path: '/api/master-admin/admins/{id}',
  ),
  actions: [
    ApiAction(
      label: 'Set Status',
      method: 'PATCH',
      path: '/api/master-admin/admins/{id}/status',
      icon: Icons.toggle_on,
      bodyTemplate: {'status': 'active'},
    ),
    ApiAction(
      label: 'Change Password',
      method: 'PATCH',
      path: '/api/master-admin/admins/{id}/password',
      icon: Icons.lock_reset,
      bodyTemplate: {'password': ''},
    ),
  ],
);
const customersModule = ApiModule(
  title: 'Customers',
  shortTitle: 'Customers',
  description: 'Customer accounts and status controls.',
  icon: Icons.people,
  listPath: '/api/master-admin/customers',
  titleFields: ['name'],
  subtitleFields: ['email', 'phone'],
  chipFields: ['status'],
  editAction: ApiAction(
    label: 'Edit Customer',
    method: 'PUT',
    path: '/api/master-admin/customers/{id}',
  ),
  actions: [
    ApiAction(
      label: 'Set Status',
      method: 'PATCH',
      path: '/api/master-admin/customers/{id}/status',
      icon: Icons.toggle_on,
      bodyTemplate: {'status': 'active'},
    ),
    ApiAction(
      label: 'Change Password',
      method: 'PATCH',
      path: '/api/master-admin/customers/{id}/password',
      icon: Icons.lock_reset,
      bodyTemplate: {'password': ''},
    ),
  ],
);
const masterTransactionsModule = ApiModule(
  title: 'Transactions',
  shortTitle: 'Payments',
  description: 'Subscription payments and receipts.',
  icon: Icons.account_balance_wallet,
  listPath: '/api/master-admin/transactions?firmId={firmId}',
  titleFields: ['description', 'firmName'],
  subtitleFields: ['createdAt'],
  chipFields: ['amount', 'status'],
  createFields: [
    FormFieldSpec('firmId', 'Firm ID'),
    FormFieldSpec('amount', 'Amount', number: true),
    FormFieldSpec('method', 'Method'),
    FormFieldSpec('notes', 'Notes'),
  ],
  createAction: ApiAction(
    label: 'Record Payment',
    method: 'POST',
    path: '/api/master-admin/transactions',
  ),
);
const resetAnyUserPasswordModule = ApiModule(
  title: 'Reset User Password',
  shortTitle: 'Passwords',
  description:
      'Search any user by name, email, phone, or role and set a new password.',
  icon: Icons.lock_reset,
  listPath: '/api/master-admin/users?q={query}',
  defaultQuery: '',
  queryLabel: 'Search name, phone, email, or role',
  titleFields: ['name'],
  subtitleFields: ['email', 'phone', 'firmName'],
  chipFields: ['role', 'status'],
  actions: [
    ApiAction(
      label: 'Set New Password',
      method: 'PUT',
      path: '/api/master-admin/users/{id}/password',
      icon: Icons.password,
      bodyTemplate: {'password': ''},
    ),
  ],
);

ApiModule customerRequestsModule(UserSession user) => ApiModule(
  title: 'My Service Requests',
  shortTitle: 'My RMAs',
  description: 'Your repair history and current service statuses.',
  icon: Icons.assignment_ind,
  listPath:
      '/api/public/service-requests?phone=${Uri.encodeComponent(user.phone ?? '')}',
  titleFields: const ['rmaCode'],
  subtitleFields: const ['createdAt'],
  chipFields: const ['status'],
);
const preRmaModule = ApiModule(
  title: 'Pre-RMA Requests',
  shortTitle: 'Pre-RMA',
  description: 'Customer pre-service request codes.',
  icon: Icons.qr_code,
  listPath: '/api/customer/pre-service-requests',
  titleFields: ['code', 'rmaCode'],
  subtitleFields: ['createdAt'],
  chipFields: ['status'],
  createLabel: 'Create Pre-RMA',
  createFields: [
    FormFieldSpec('firmId', 'Firm ID'),
    FormFieldSpec(
      'servicedProducts',
      'Serviced Products JSON',
      multiline: true,
    ),
  ],
  createAction: ApiAction(
    label: 'Create Pre-RMA',
    method: 'POST',
    path: '/api/customer/pre-service-requests',
  ),
);
const serviceCenterRequestsModule = ApiModule(
  title: 'Service Center Requests',
  shortTitle: 'Requests',
  description: 'Accept products and update item-level service-center status.',
  icon: Icons.handyman,
  listPath: '/api/service-center/requests',
  titleFields: ['rmaCode'],
  subtitleFields: ['requesterInfo.name'],
  chipFields: ['status'],
  actions: [
    ApiAction(
      label: 'Accept Item',
      method: 'POST',
      path: '/api/service-center/requests/{id}/items/{serialNumber}/accept',
      icon: Icons.download_done,
      bodyTemplate: {},
    ),
    ApiAction(
      label: 'Update Item Status',
      method: 'PATCH',
      path: '/api/service-center/requests/{id}/items/{serialNumber}/status',
      icon: Icons.update,
      bodyTemplate: {'status': 'in_repair', 'details': ''},
    ),
  ],
);
const serviceCenterSerialModule = ApiModule(
  title: 'Find By Serial',
  shortTitle: 'Serial',
  description: 'Search service-center queue by serial number.',
  icon: Icons.qr_code_scanner,
  listPath: '/api/service-center/find-by-serial?serialNumber={query}',
  defaultQuery: '',
  queryLabel: 'Serial number',
  titleFields: ['serialNumber', 'rmaCode'],
  subtitleFields: ['productName'],
  chipFields: ['status'],
);
const engineerJobsModule = ApiModule(
  title: 'Engineer Jobs',
  shortTitle: 'Jobs',
  description:
      'Assigned on-site jobs, progress updates, close OTP, and escalation.',
  icon: Icons.engineering,
  listPath: '/api/on-site/requests',
  titleFields: ['ticketId', 'customerName'],
  subtitleFields: ['address', 'phone'],
  chipFields: ['status', 'priority'],
  actions: [
    ApiAction(
      label: 'Update Status',
      method: 'PATCH',
      path: '/api/on-site/requests/{_id}/status',
      icon: Icons.update,
      bodyTemplate: {'status': 'reached', 'notes': ''},
    ),
    ApiAction(
      label: 'Send Close OTP',
      method: 'POST',
      path: '/api/on-site/requests/{_id}/otp',
      icon: Icons.password,
      bodyTemplate: {},
    ),
    ApiAction(
      label: 'Close Job',
      method: 'POST',
      path: '/api/on-site/requests/{_id}/close',
      icon: Icons.task_alt,
      bodyTemplate: {'otp': '', 'resolution': '', 'charge': 0},
    ),
    ApiAction(
      label: 'Escalate',
      method: 'POST',
      path: '/api/on-site/requests/{_id}/escalate',
      icon: Icons.priority_high,
      bodyTemplate: {'reason': ''},
    ),
  ],
);
