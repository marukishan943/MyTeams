import '../../../../widgets/motion.dart';
import '../../../../widgets/app_snack.dart';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../../../../core/services/crm_lists_service.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import '../../domain/entities/customer.dart';
import '../bloc/customer_bloc.dart';
import '../bloc/customer_event.dart';
import '../bloc/customer_state.dart';

const Color _kPrimaryBlue = Color(0xFF3949AB);

class CustomerImageData {
  final String path;
  final Uint8List bytes;

  CustomerImageData({required this.path, required this.bytes});
}

/// Add Customer and Edit Customer: the same fields as the web portal's customer form
/// (plus photo upload, which field staff use on the phone).
class AddCustomerScreen extends StatefulWidget {
  /// set = edit this customer (same form and checks as adding)
  final Customer? existing;

  const AddCustomerScreen({super.key, this.existing});

  @override
  State<AddCustomerScreen> createState() => _AddCustomerScreenState();
}

class _AddCustomerScreenState extends State<AddCustomerScreen> {
  final _formKey = GlobalKey<FormState>();
  bool _isSaving = false;

  // ─── Basic Details ──────────────────────────────────────────────────
  final _idController = TextEditingController();
  /// next free ID, shown as a hint (an empty ID is numbered by the database, like the web's next number)
  String _nextId = '';
  final _nameController = TextEditingController();
  final _companyController = TextEditingController();
  String _selectedStaff = '';
  List<String> _staffList = [];
  final _phoneController = TextEditingController();
  /// web: "Apply Formatting" - keep digits only and remove +91 / leading 0
  bool _applyFormatting = true;
  bool _phoneOptional = false;
  final _emailController = TextEditingController();
  final _websiteController = TextEditingController();
  String _selectedCategory = '';
  /// categories from the web portal's Settings > Customer Categories
  List<String> _categoryList = [];
  final _gstController = TextEditingController();

  // ─── Address Details ────────────────────────────────────────────────
  bool _showAddressDetails = false;
  final _latLongController = TextEditingController();
  final _streetController = TextEditingController();
  final _areaController = TextEditingController();
  final _cityController = TextEditingController();
  final _stateController = TextEditingController();
  final _pincodeController = TextEditingController();
  final _countryController = TextEditingController(text: 'India');

  // ─── Photos ─────────────────────────────────────────────────────────
  final ImagePicker _picker = ImagePicker();
  final List<CustomerImageData> _selectedVisitImages = [];
  List<String> _keptImages = [];

  @override
  void initState() {
    super.initState();
    final c = widget.existing;
    if (c != null) {
      _idController.text = c.customerNumber;
      _selectedStaff = c.staffName;
      _nameController.text = c.name;
      _companyController.text = c.company;
      _phoneController.text = c.phone;
      _emailController.text = c.email;
      _websiteController.text = c.website;
      _selectedCategory = c.category;
      _gstController.text = c.gst;
      _latLongController.text = c.latLong;
      _streetController.text = c.street;
      _areaController.text = c.area;
      _cityController.text = c.city;
      _stateController.text = c.state;
      _pincodeController.text = c.pincode;
      if (c.country.isNotEmpty) _countryController.text = c.country;
      _keptImages = List<String>.from(c.visitImages);
      // the web opens the address section when editing
      _showAddressDetails = true;
    }
    _loadLists();
  }

  /// Team members, categories and settings from the same tables the web portal uses
  Future<void> _loadLists() async {
    final staff = await CrmListsService.staff();
    final cats = await CrmListsService.customerCategories();
    final optional = await CrmListsService.phoneOptional();
    final next = widget.existing == null ? await _loadNextId() : '';
    if (!mounted) return;
    setState(() {
      _categoryList = [...cats.names];
      // an existing customer's category stays selectable even if it was removed in Settings
      if (_selectedCategory.isNotEmpty && !_categoryList.contains(_selectedCategory)) _categoryList.insert(0, _selectedCategory);
      if (_selectedCategory.isEmpty) _selectedCategory = cats.defaultName;
      _staffList = staff;
      if (_selectedStaff.isNotEmpty && !_staffList.contains(_selectedStaff)) _staffList = [_selectedStaff, ..._staffList];
      if (widget.existing == null && _selectedStaff.isEmpty) _selectedStaff = CrmListsService.defaultStaff(staff);
      _phoneOptional = optional;
      _nextId = next;
    });
  }

  Future<String> _loadNextId() async {
    try {
      var max = 0;
      for (var from = 0;; from += 1000) {
        final rows = await Supabase.instance.client
            .from('customers')
            .select('customer_number')
            .order('id')
            .range(from, from + 999) as List<dynamic>;
        for (final r in rows) {
          final n = int.tryParse((r['customer_number'] ?? '').toString().replaceAll(RegExp(r'\D'), '')) ?? 0;
          if (n > max) max = n;
        }
        if (rows.length < 1000) break;
      }
      return '${max + 1}';
    } catch (_) {
      return '';
    }
  }

  /// true when another customer of this company already has [id] (web: "ID ... is already used by another customer")
  Future<bool> _idTaken(String id) async {
    try {
      var q = Supabase.instance.client.from('customers').select('id').eq('customer_number', id);
      if (widget.existing != null) q = q.neq('id', widget.existing!.id);
      final rows = await q.limit(1) as List<dynamic>;
      return rows.isNotEmpty;
    } catch (_) {
      return false;
    }
  }

  @override
  void dispose() {
    for (final c in [
      _idController,
      _nameController,
      _companyController,
      _phoneController,
      _emailController,
      _websiteController,
      _gstController,
      _latLongController,
      _streetController,
      _areaController,
      _cityController,
      _stateController,
      _pincodeController,
      _countryController,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  /// same as the web: digits only, a leading 91 (12 digits) or 0 (11 digits) is removed
  static String _formatPhone(String raw) {
    var d = raw.replaceAll(RegExp(r'\D'), '');
    if (d.length == 12 && d.startsWith('91')) d = d.substring(2);
    if (d.length == 11 && d.startsWith('0')) d = d.substring(1);
    return d;
  }

  void _showError(String message) {
    ScaffoldMessenger.of(context).showSnackBar(
      AppSnack.bar(content: Text(message), backgroundColor: Colors.red, behavior: SnackBarBehavior.floating),
    );
  }

  Future<void> _showImageSourceDialog() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (ctx) {
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text('Select Image Source', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                const SizedBox(height: 16),
                ListTile(
                  leading: const Icon(Icons.camera_alt_outlined, color: _kPrimaryBlue),
                  title: const Text('Take Photo (Camera)'),
                  onTap: () => Navigator.pop(ctx, ImageSource.camera),
                ),
                ListTile(
                  leading: const Icon(Icons.photo_library_outlined, color: _kPrimaryBlue),
                  title: const Text('Choose from Gallery'),
                  onTap: () => Navigator.pop(ctx, ImageSource.gallery),
                ),
              ],
            ),
          ),
        );
      },
    );

    if (source != null && mounted) {
      try {
        final picked = await _picker.pickImage(source: source, maxWidth: 1600, imageQuality: 75);
        if (picked != null) {
          final bytes = await picked.readAsBytes();
          if (mounted) {
            setState(() => _selectedVisitImages.add(CustomerImageData(path: picked.path, bytes: bytes)));
          }
        }
      } catch (e) {
        if (mounted) _showError('Failed to pick image: $e');
      }
    }
  }

  Future<void> _saveCustomer() async {
    if (!FormReveal.validate(_formKey)) return;

    final existing = widget.existing;
    final id = _idController.text.trim();
    final raw = _phoneController.text.trim();
    final phone = _applyFormatting ? _formatPhone(raw) : raw;
    if (_selectedStaff.isEmpty) return _showError('Staff is required.');
    if (phone.isEmpty && !_phoneOptional) return _showError('Phone is required.');
    if (_selectedCategory.isEmpty) return _showError('Category is required.');

    setState(() => _isSaving = true);
    if (id.isNotEmpty && await _idTaken(id)) {
      if (!mounted) return;
      setState(() => _isSaving = false);
      return _showError('ID $id is already used by another customer.');
    }

    // same rule as the web portal: one mobile number = one lead / customer
    // (an old record keeps its number; only a new or changed number is checked)
    if (phone.isNotEmpty && (existing == null || _formatPhone(phone) != _formatPhone(existing.phone))) {
      final owner = await CrmListsService.phoneOwner(phone, excludeCustomerId: existing?.id);
      if (!mounted) return;
      if (owner != null) {
        setState(() => _isSaving = false);
        return _showError('This mobile number is already used by $owner. One number can have only one lead / customer.');
      }
    }

    // photos go to the shared file store first, so the customer saves their web links
    final images = <String>[..._keptImages];
    try {
      for (final img in _selectedVisitImages) {
        images.add(await CrmListsService.uploadLeadImage(img.bytes, img.path.split('/').last));
      }
    } catch (_) {
      if (!mounted) return;
      setState(() => _isSaving = false);
      return _showError('Could not upload the photo. Please check the internet and try again.');
    }
    if (!mounted) return;

    final street = _streetController.text.trim();
    final area = _areaController.text.trim();
    final customer = Customer(
      id: existing?.id ?? '',
      customerNumber: id,
      staffName: _selectedStaff,
      name: _nameController.text.trim(),
      company: _companyController.text.trim(),
      phone: phone,
      email: _emailController.text.trim(),
      website: _websiteController.text.trim(),
      category: _selectedCategory,
      gst: _gstController.text.trim().toUpperCase(),
      territory: existing?.territory ?? '',
      address: [street, area].where((e) => e.isNotEmpty).join(', '),
      street: street,
      area: area,
      latLong: _latLongController.text.trim(),
      city: _cityController.text.trim(),
      state: _stateController.text.trim(),
      pincode: _pincodeController.text.trim(),
      country: _countryController.text.trim(),
      visitImages: images,
      status: existing?.status ?? 'Active',
      createdBy: existing?.createdBy ?? '',
      createdAt: existing?.createdAt ?? DateTime.now(),
      updatedAt: DateTime.now(),
    );

    context.read<CustomerBloc>().add(existing != null ? UpdateCustomerEvent(customer) : CreateCustomerEvent(customer));
  }

  @override
  Widget build(BuildContext context) {
    final isEdit = widget.existing != null;
    return BlocListener<CustomerBloc, CustomerState>(
      listener: (context, state) {
        if (!_isSaving) return;
        if (state is CustomerOperationSuccess) {
          _isSaving = false;
          ScaffoldMessenger.of(context).showSnackBar(
            AppSnack.bar(
              content: Text(state.message),
              backgroundColor: const Color(0xFF2E7D32),
              behavior: SnackBarBehavior.floating,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
            ),
          );
          context.pop();
        } else if (state is CustomerError) {
          setState(() => _isSaving = false);
          _showError(state.message);
        }
      },
      child: Scaffold(
        backgroundColor: Colors.white,
        appBar: AppBar(
          backgroundColor: _kPrimaryBlue,
          elevation: 0,
          leading: IconButton(
            icon: const Icon(Icons.arrow_back, color: Colors.white),
            onPressed: () => context.pop(),
          ),
          title: Text(
            isEdit ? 'Edit Customer #${widget.existing!.customerNumber}' : 'Add Customer',
            style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 18),
            overflow: TextOverflow.ellipsis,
          ),
        ),
        body: Form(
          key: _formKey,
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // ─── Basic Details ───────────────────────────────────────
                _buildLabel('ID', required: true),
                _buildUnderlineField(
                  controller: _idController,
                  hint: _nextId.isNotEmpty ? '$_nextId (next number)' : 'Next number',
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  // an edited customer must keep an ID; a new one may leave it for the next number
                  validator: (val) => isEdit && (val ?? '').trim().isEmpty ? 'ID is required' : null,
                ),
                const SizedBox(height: 16),

                _buildLabel('Name', required: true),
                _buildUnderlineField(
                  controller: _nameController,
                  suffixIcon: Icons.perm_contact_calendar_outlined,
                  validator: (val) => val == null || val.trim().isEmpty ? 'Name is required' : null,
                ),
                const SizedBox(height: 16),

                _buildLabel('Company'),
                _buildUnderlineField(controller: _companyController, suffixIcon: Icons.business_outlined),
                const SizedBox(height: 16),

                _buildLabel('Staff', required: true),
                const SizedBox(height: 6),
                _buildBoxedDropdown(
                  value: _selectedStaff.isEmpty ? 'Please Select' : _selectedStaff,
                  items: ['Please Select', ..._staffList],
                  onChanged: (val) => setState(() => _selectedStaff = (val == null || val == 'Please Select') ? '' : val),
                  prefixIcon: Icons.badge_outlined,
                ),
                const SizedBox(height: 16),

                Row(
                  children: [
                    Expanded(child: _buildLabel('Phone', required: !_phoneOptional)),
                    InkWell(
                      onTap: () => setState(() => _applyFormatting = !_applyFormatting),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          SizedBox(
                            width: 28,
                            height: 28,
                            child: Checkbox(
                              value: _applyFormatting,
                              activeColor: _kPrimaryBlue,
                              visualDensity: VisualDensity.compact,
                              onChanged: (v) => setState(() => _applyFormatting = v ?? true),
                            ),
                          ),
                          const Text('Apply Formatting', style: TextStyle(fontSize: 12, color: Color(0xFF757575))),
                        ],
                      ),
                    ),
                  ],
                ),
                _buildUnderlineField(
                  controller: _phoneController,
                  prefixText: '+91 ',
                  suffixIcon: Icons.phone,
                  keyboardType: TextInputType.phone,
                ),
                const SizedBox(height: 16),

                _buildLabel('Email'),
                _buildUnderlineField(
                  controller: _emailController,
                  suffixIcon: Icons.email_outlined,
                  keyboardType: TextInputType.emailAddress,
                ),
                const SizedBox(height: 16),

                _buildLabel('Website'),
                _buildUnderlineField(
                  controller: _websiteController,
                  suffixIcon: Icons.public,
                  keyboardType: TextInputType.url,
                ),
                const SizedBox(height: 16),

                _buildLabel('Category', required: true),
                const SizedBox(height: 6),
                _buildCategorySelector(),
                const SizedBox(height: 16),

                _buildLabel('GST'),
                _buildUnderlineField(controller: _gstController, suffixIcon: Icons.description_outlined, capitalize: true),
                const SizedBox(height: 20),

                // ─── Address Details (Expandable) ────────────────────────
                Container(
                  color: const Color(0xFFF6F8FA),
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
                  child: InkWell(
                    onTap: () => setState(() => _showAddressDetails = !_showAddressDetails),
                    child: Row(
                      children: [
                        Icon(_showAddressDetails ? Icons.remove_circle : Icons.add_circle, color: _kPrimaryBlue, size: 24),
                        const SizedBox(width: 8),
                        const Text(
                          'Address Details',
                          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: _kPrimaryBlue),
                        ),
                      ],
                    ),
                  ),
                ),
                if (_showAddressDetails) ...[
                  const SizedBox(height: 12),
                  _buildLabel('Location'),
                  _buildUnderlineField(
                    controller: _latLongController,
                    hint: '22.3039, 70.8022',
                    suffixIcon: Icons.location_on_outlined,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true),
                  ),
                  const SizedBox(height: 12),
                  _buildLabel('Street'),
                  _buildUnderlineField(controller: _streetController),
                  const SizedBox(height: 12),
                  _buildLabel('Area'),
                  _buildUnderlineField(controller: _areaController),
                  const SizedBox(height: 12),
                  _buildLabel('City'),
                  _buildUnderlineField(controller: _cityController),
                  const SizedBox(height: 12),
                  _buildLabel('State'),
                  _buildUnderlineField(controller: _stateController),
                  const SizedBox(height: 12),
                  _buildLabel('Pincode'),
                  _buildUnderlineField(controller: _pincodeController, keyboardType: TextInputType.number),
                  const SizedBox(height: 12),
                  _buildLabel('Country'),
                  _buildUnderlineField(controller: _countryController),
                ],
                const SizedBox(height: 24),

                // ─── Photos (mobile) ─────────────────────────────────────
                _buildLabel('Visit Image'),
                const SizedBox(height: 10),
                _buildImagePickerRow(),
                const SizedBox(height: 36),

                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: ElevatedButton(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: _kPrimaryBlue,
                      disabledBackgroundColor: _kPrimaryBlue.withValues(alpha: 0.6),
                      elevation: 2,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                    ),
                    onPressed: _isSaving ? null : _saveCustomer,
                    child: _isSaving
                        ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                        : const Text('Save', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: Colors.white)),
                  ),
                ),
                const SizedBox(height: 32),
              ],
            ),
          ),
        ),
      ),
    );
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  Widget _buildLabel(String text, {bool required = false}) {
    return RichText(
      text: TextSpan(
        text: text,
        style: const TextStyle(fontSize: 13, color: Color(0xFF757575), fontWeight: FontWeight.w500),
        children: required
            ? [const TextSpan(text: ' *', style: TextStyle(color: Colors.red, fontWeight: FontWeight.bold))]
            : null,
      ),
    );
  }

  Widget _buildUnderlineField({
    required TextEditingController controller,
    String? hint,
    String? prefixText,
    IconData? suffixIcon,
    TextInputType? keyboardType,
    List<TextInputFormatter>? inputFormatters,
    String? Function(String?)? validator,
    bool capitalize = false,
  }) {
    return ShakeOnError(child: TextFormField(
      controller: controller,
      keyboardType: keyboardType,
      inputFormatters: inputFormatters,
      textCapitalization: capitalize ? TextCapitalization.characters : TextCapitalization.none,
      validator: validator,
      style: const TextStyle(fontSize: 15, color: Color(0xFF212121)),
      decoration: InputDecoration(
        hintText: hint,
        hintStyle: const TextStyle(color: Color(0xFFBDBDBD), fontSize: 14),
        prefixText: prefixText,
        prefixStyle: const TextStyle(fontSize: 15, color: Color(0xFF212121), fontWeight: FontWeight.w500),
        suffixIcon: suffixIcon != null ? Icon(suffixIcon, color: const Color(0xFF757575), size: 22) : null,
        isDense: true,
        contentPadding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
        enabledBorder: const UnderlineInputBorder(borderSide: BorderSide(color: Color(0xFFD6D6D6))),
        focusedBorder: const UnderlineInputBorder(borderSide: BorderSide(color: _kPrimaryBlue, width: 2)),
      ),
    ));
  }

  Widget _buildBoxedDropdown({
    required String value,
    required List<String> items,
    required ValueChanged<String?> onChanged,
    IconData? prefixIcon,
  }) {
    final effectiveValue = items.contains(value) ? value : (items.isNotEmpty ? items.first : null);

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
      decoration: BoxDecoration(
        color: const Color(0xFFF8FAFC),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFFCBD5E1), width: 1.2),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          borderRadius: BorderRadius.circular(12),
          dropdownColor: Colors.white,
          menuMaxHeight: 380,
          value: effectiveValue,
          isExpanded: true,
          icon: const Icon(Icons.keyboard_arrow_down, color: Color(0xFF475569)),
          items: items.map((item) {
            return DropdownMenuItem<String>(
              value: item,
              child: Row(
                children: [
                  if (prefixIcon != null) ...[
                    Icon(prefixIcon, size: 18, color: _kPrimaryBlue),
                    const SizedBox(width: 10),
                  ],
                  Expanded(
                    child: Text(
                      item,
                      style: const TextStyle(fontSize: 15, color: Color(0xFF1E293B), fontWeight: FontWeight.w500),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],
              ),
            );
          }).toList(),
          onChanged: onChanged,
        ),
      ),
    );
  }

  Widget _buildCategorySelector() {
    if (_categoryList.isEmpty) {
      return const Padding(padding: EdgeInsets.symmetric(vertical: 8), child: LinearProgressIndicator(minHeight: 2));
    }
    return Wrap(
      spacing: 10,
      runSpacing: 10,
      children: _categoryList.map(_buildCategoryChip).toList(),
    );
  }

  Widget _buildCategoryChip(String label) {
    final isSelected = _selectedCategory == label;
    return GestureDetector(
      onTap: () => setState(() => _selectedCategory = label),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
        decoration: BoxDecoration(
          color: isSelected ? _kPrimaryBlue : const Color(0xFFE8EAF6),
          borderRadius: BorderRadius.circular(6),
        ),
        child: Text(
          label,
          style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: isSelected ? Colors.white : _kPrimaryBlue),
        ),
      ),
    );
  }

  Widget _buildImagePickerRow() {
    Widget thumb(Widget image, VoidCallback onRemove) => Container(
          width: 80,
          height: 80,
          margin: const EdgeInsets.only(right: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: const Color(0xFFE0E0E0)),
          ),
          child: Stack(
            fit: StackFit.expand,
            children: [
              ClipRRect(borderRadius: BorderRadius.circular(7), child: image),
              Positioned(
                top: 2,
                right: 2,
                child: GestureDetector(
                  onTap: onRemove,
                  child: Container(
                    padding: const EdgeInsets.all(2),
                    decoration: const BoxDecoration(color: Colors.black54, shape: BoxShape.circle),
                    child: const Icon(Icons.close, size: 14, color: Colors.white),
                  ),
                ),
              ),
            ],
          ),
        );

    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          GestureDetector(
            onTap: _showImageSourceDialog,
            child: Container(
              width: 80,
              height: 80,
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: const Color(0xFFE0E0E0), width: 1.5),
              ),
              child: const Icon(Icons.add, size: 36, color: _kPrimaryBlue),
            ),
          ),
          const SizedBox(width: 10),
          for (final url in List<String>.from(_keptImages))
            thumb(
              url.startsWith('http')
                  ? Image.network(url, fit: BoxFit.cover, cacheWidth: 300,
                      errorBuilder: (_, __, ___) => const Icon(Icons.broken_image_outlined, color: Colors.grey))
                  : const Icon(Icons.broken_image_outlined, color: Colors.grey),
              () => setState(() => _keptImages.remove(url)),
            ),
          for (final img in List<CustomerImageData>.from(_selectedVisitImages))
            thumb(Image.memory(img.bytes, fit: BoxFit.cover), () => setState(() => _selectedVisitImages.remove(img))),
        ],
      ),
    );
  }
}
