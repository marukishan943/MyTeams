import '../../../../widgets/motion.dart';
import '../../../../widgets/filter_sheet.dart';
import '../../../../core/services/crm_lists_service.dart';
import '../../../../core/services/role_permission_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import '../../domain/entities/customer.dart';
import '../bloc/customer_bloc.dart';
import '../bloc/customer_event.dart';
import '../bloc/customer_state.dart';
import 'customer_detail_screen.dart';

const Color _kPrimaryBlue = Color(0xFF3949AB);

class CustomersScreen extends StatefulWidget {
  const CustomersScreen({super.key});

  @override
  State<CustomersScreen> createState() => _CustomersScreenState();
}

class _CustomersScreenState extends State<CustomersScreen> {
  final TextEditingController _searchController = TextEditingController();
  /// the + button hides while scrolling down the list
  final _fab = FabScrollController();

  @override
  void initState() {
    super.initState();
    context.read<CustomerBloc>().add(const LoadCustomers());
  }

  @override
  void dispose() {
    _searchController.dispose();
    _fab.dispose();
    super.dispose();
  }

  Future<void> _showFilterDialog(List<Customer> allCustomers) async {
    // the company's customer categories (web Settings → Customer Categories), not fixed names
    final categories = (await CrmListsService.customerCategories()).names;
    if (!mounted) return;
    final state = context.read<CustomerBloc>().state;
    String currentStaff = 'All';
    String currentCategory = 'All';
    String currentStatus = 'All';
    DateTime? currentStartDate;
    DateTime? currentEndDate;

    if (state is CustomerLoaded) {
      currentStaff = state.selectedStaff;
      currentCategory = state.selectedCategory;
      currentStatus = state.selectedStatus;
      currentStartDate = state.startDate;
      currentEndDate = state.endDate;
    }

    final uniqueStaff = {'All', ...allCustomers.map((c) => c.staffName).where((s) => s.isNotEmpty)};
    final staffList = uniqueStaff.toList();


    final bloc = context.read<CustomerBloc>();
    String tempStaff = currentStaff;
    String tempCategory = currentCategory;
    String tempStatus = currentStatus;
    DateTime? tempStart = currentStartDate;
    DateTime? tempEnd = currentEndDate;
    // a panel from the bottom (like Leads and Tasks), not a dialog over the whole screen
    await showFilterSheet<void>(
      context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) => FilterSheetLayout(
          onClear: () => setSheet(() {
            tempStaff = 'All';
            tempCategory = 'All';
            tempStatus = 'All';
            tempStart = null;
            tempEnd = null;
          }),
          onApply: () {
            bloc.add(FilterCustomers(
              staffName: tempStaff,
              category: tempCategory,
              status: tempStatus,
              territory: 'All',
              startDate: tempStart,
              endDate: tempEnd,
            ));
            Navigator.pop(ctx);
          },
          children: [
            FilterDropdown(
              label: 'Staff',
              value: tempStaff,
              items: [for (final s in staffList) (s, s)],
              onChanged: (v) => setSheet(() => tempStaff = v),
            ),
            FilterDropdown(
              label: 'Category',
              value: tempCategory,
              items: [for (final c in ['All', ...categories]) (c, c)],
              onChanged: (v) => setSheet(() => tempCategory = v),
            ),
            FilterDropdown(
              label: 'Status',
              value: tempStatus,
              items: const [('All', 'All'), ('Active', 'Active'), ('Inactive', 'Inactive')],
              onChanged: (v) => setSheet(() => tempStatus = v),
            ),
            FilterDateRange(
              label: 'Date',
              from: tempStart,
              to: tempEnd,
              onFrom: (d) => setSheet(() => tempStart = d),
              onTo: (d) => setSheet(() => tempEnd = d),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: _kPrimaryBlue,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => context.pop(),
        ),
        title: const Text(
          'Customers',
          style: TextStyle(
            color: Colors.white,
            fontWeight: FontWeight.w600,
            fontSize: 18,
          ),
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh, color: Colors.white),
            tooltip: 'Refresh',
            onPressed: () {
              _searchController.clear();
              context.read<CustomerBloc>().add(const FilterCustomers(
                    staffName: 'All',
                    category: 'All',
                    status: 'All',
                    territory: 'All',
                    startDate: null,
                    endDate: null,
                  ));
              context.read<CustomerBloc>().add(const RefreshCustomers());
            },
          ),
          BlocBuilder<CustomerBloc, CustomerState>(
            builder: (context, state) {
              final allCustomers = state is CustomerLoaded ? state.allCustomers : <Customer>[];
              return IconButton(
                icon: const Icon(Icons.filter_alt, color: Colors.white),
                tooltip: 'Filter',
                onPressed: () => _showFilterDialog(allCustomers),
              );
            },
          ),
        ],
      ),
      body: Column(
        children: [
          // ─── Search Bar ──────────────────────────────────────────────
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
            child: Container(
              height: 46,
              decoration: BoxDecoration(
                color: const Color(0xFFF8FAFC),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: const Color(0xFFCBD5E1), width: 1.2),
              ),
              child: TextField(
                controller: _searchController,
                style: const TextStyle(
                  fontSize: 15,
                  color: Color(0xFF1E293B),
                  fontWeight: FontWeight.w500,
                ),
                onChanged: (query) {
                  context.read<CustomerBloc>().add(SearchCustomers(query));
                  setState(() {});
                },
                decoration: InputDecoration(
                  hintText: 'Search customers...',
                  hintStyle: const TextStyle(
                    color: Color(0xFF94A3B8),
                    fontSize: 14.5,
                    fontWeight: FontWeight.w400,
                  ),
                  prefixIcon: const Icon(
                    Icons.search,
                    color: Color(0xFF64748B),
                    size: 20,
                  ),
                  suffixIcon: _searchController.text.isNotEmpty
                      ? IconButton(
                          icon: const Icon(Icons.close, color: Color(0xFF94A3B8), size: 18),
                          onPressed: () {
                            _searchController.clear();
                            context.read<CustomerBloc>().add(const SearchCustomers(''));
                            setState(() {});
                          },
                        )
                      : null,
                  border: InputBorder.none,
                  enabledBorder: InputBorder.none,
                  focusedBorder: InputBorder.none,
                  errorBorder: InputBorder.none,
                  disabledBorder: InputBorder.none,
                  focusedErrorBorder: InputBorder.none,
                  filled: false,
                  fillColor: Colors.transparent,
                  isDense: true,
                  contentPadding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 12,
                  ),
                ),
              ),
            ),
          ),

          // ─── Customer List ───────────────────────────────────────────
          Expanded(
            child: BlocBuilder<CustomerBloc, CustomerState>(
              builder: (context, state) {
                if (state is CustomerLoading || state is CustomerInitial) {
                  return const PageLoader(label: 'Loading customers…');
                }

                if (state is CustomerError) {
                  return Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.error_outline, size: 48, color: Colors.red),
                        const SizedBox(height: 12),
                        Text(state.message, style: const TextStyle(color: Colors.grey)),
                        const SizedBox(height: 12),
                        ElevatedButton(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: _kPrimaryBlue,
                            foregroundColor: Colors.white,
                          ),
                          onPressed: () => context.read<CustomerBloc>().add(const LoadCustomers()),
                          child: const Text('Retry'),
                        ),
                      ],
                    ),
                  );
                }

                if (state is CustomerLoaded) {
                  final customers = state.filteredCustomers;

                  if (customers.isEmpty) {
                    return const Center(
                      child: Text(
                        'No customers found',
                        style: TextStyle(color: Colors.grey, fontSize: 15),
                      ),
                    );
                  }

                  return NotificationListener<UserScrollNotification>(
                    onNotification: _fab.onScroll,
                    child: ListView.separated(
                    padding: const EdgeInsets.only(top: 4, bottom: 84),
                    itemCount: customers.length,
                    separatorBuilder: (_, __) => const Divider(
                      height: 1,
                      thickness: 1,
                      color: Color(0xFFF0F0F0),
                      indent: 16,
                      endIndent: 16,
                    ),
                    itemBuilder: (context, index) {
                      final customer = customers[index];
                      return FadeSlideIn(
                        onceKey: 'customer-${customer.id}',
                        delay: FadeSlideIn.stagger(index, stepMs: 35),
                        child: PressScale(child: _buildCustomerItem(context, customer)),
                      );
                    },
                  ),
                  );
                }

                return const SizedBox.shrink();
              },
            ),
          ),
        ],
      ),
      floatingActionButton: RolePermissionService.instance.canAddCustomer
          ? ScrollHideFab(
              controller: _fab,
              child: FloatingActionButton(
                backgroundColor: _kPrimaryBlue,
                elevation: 4,
                onPressed: () => context.push('/customers/add'),
                child: const Icon(Icons.add, color: Colors.white, size: 32),
              ),
            )
          : null,
    );
  }

  Widget _buildCustomerItem(BuildContext context, Customer customer) {
    // Formatting title: "Name, Company" or just Name
    final hasCompany = customer.company.isNotEmpty;
    final hasCity = customer.city.isNotEmpty;
    final hasTerritory = customer.territory.isNotEmpty;

    String subtitleLocation = '';
    if (hasCity) {
      subtitleLocation = customer.city;
    } else if (hasTerritory) {
      subtitleLocation = customer.territory;
    }

    String displayName = customer.name;
    if (hasCompany && customer.name.toLowerCase() != customer.company.toLowerCase()) {
      displayName = '${customer.name}, ${customer.company}';
    } else if (hasCompany && customer.name.toLowerCase() == customer.company.toLowerCase()) {
      displayName = '${customer.name}, ${customer.company}';
    }

    // Category styling
    Color categoryBg;
    Color categoryTextColor;
    final catLower = customer.category.toLowerCase();
    if (catLower == 'distributor') {
      categoryBg = const Color(0xFFE0F7FA);
      categoryTextColor = const Color(0xFF00ACC1);
    } else if (catLower == 'other') {
      categoryBg = const Color(0xFFE8F5E9);
      categoryTextColor = const Color(0xFF2E7D32);
    } else {
      // Retailer default
      categoryBg = const Color(0xFFE1F5FE);
      categoryTextColor = const Color(0xFF0288D1);
    }

    return InkWell(
      onTap: () {
        Navigator.push(
          context,
          MaterialPageRoute(
            builder: (_) => BlocProvider.value(
              value: context.read<CustomerBloc>(),
              child: CustomerDetailScreen(customer: customer),
            ),
          ),
        );
      },
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            // ─── Customer Code Badge ─────────────────────────────────────
            Container(
              width: 52,
              height: 48,
              decoration: BoxDecoration(
                color: const Color(0xFFE8EAF6),
                borderRadius: BorderRadius.circular(8),
              ),
              alignment: Alignment.center,
              child: Text(
                customer.customerNumber,
                style: const TextStyle(
                  color: _kPrimaryBlue,
                  fontSize: 15,
                  fontWeight: FontWeight.w700,
                ),
                textAlign: TextAlign.center,
              ),
            ),
            const SizedBox(width: 14),

            // ─── Info Column ─────────────────────────────────────────────
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    displayName,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      color: Color(0xFF1E1E1E),
                      height: 1.25,
                    ),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                  ),
                  if (subtitleLocation.isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(
                      subtitleLocation,
                      style: TextStyle(
                        fontSize: 13,
                        color: Colors.grey[500],
                        fontWeight: FontWeight.w500,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                  const SizedBox(height: 4),
                  Container(
                    margin: const EdgeInsets.only(top: 5),
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2.5),
                    decoration: BoxDecoration(
                      color: const Color(0xFFF1F5F9),
                      borderRadius: BorderRadius.circular(4),
                      border: Border.all(color: const Color(0xFFE2E8F0)),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(
                          Icons.badge_outlined,
                          size: 12,
                          color: Color(0xFF64748B),
                        ),
                        const SizedBox(width: 4),
                        Flexible(
                          child: Text(
                            customer.staffName.isNotEmpty ? customer.staffName : 'No Reference',
                            style: const TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w500,
                              color: Color(0xFF475569),
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),

            // ─── Category Badge ──────────────────────────────────────────
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(
                color: categoryBg,
                borderRadius: BorderRadius.circular(6),
              ),
              child: Text(
                customer.category.isNotEmpty ? customer.category : 'Retailer',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: categoryTextColor,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
