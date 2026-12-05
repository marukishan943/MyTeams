import '../../../../widgets/motion.dart';
import '../../../../widgets/app_snack.dart';
import '../../../../core/services/role_permission_service.dart';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import '../../../../core/services/lead_stages_service.dart';
import '../../../../core/services/crm_lists_service.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import '../../domain/entities/lead.dart';
import '../bloc/lead_bloc.dart';
import '../bloc/lead_event.dart';
import '../bloc/lead_state.dart';
import '../bloc/lead_detail_bloc.dart';
import '../bloc/lead_detail_event.dart';
import '../bloc/lead_detail_state.dart';

const Color _kPrimaryBlue = Color(0xFF3949AB);

class LeadImageData {
  final String path;
  final Uint8List bytes;

  LeadImageData({required this.path, required this.bytes});
}

/// Add Lead and Edit Lead: the same fields as the web portal's lead form
/// (plus photo upload, which field staff use on the phone).
class AddLeadScreen extends StatefulWidget {
  /// null = add a new lead (needs a LeadBloc above); a lead = edit it (needs its LeadDetailBloc above)
  final Lead? existing;

  const AddLeadScreen({super.key, this.existing});

  @override
  State<AddLeadScreen> createState() => _AddLeadScreenState();
}

class _AddLeadScreenState extends State<AddLeadScreen> {
  final _formKey = GlobalKey<FormState>();
  int _currentStep = 0; // 0 = Contact, 1 = Lead
  bool _isSaving = false;

  bool get _isEdit => widget.existing != null;

  // ─── Contact details (web: "Contact Details") ──────────────────────
  final _nameController = TextEditingController();
  final _companyController = TextEditingController();
  final _phoneController = TextEditingController();
  final _emailController = TextEditingController();
  final _websiteController = TextEditingController();
  final _gstController = TextEditingController();
  final _latLongController = TextEditingController();
  final _addressController = TextEditingController();
  final _cityController = TextEditingController();
  final _stateController = TextEditingController();
  final _pincodeController = TextEditingController();
  final _countryController = TextEditingController(text: 'India');
  bool _showAddressDetails = false;
  String _selectedStaff = '';
  List<String> _staffList = [];
  bool _phoneOptional = false;

  // ─── Lead details (web: "Lead Details") ─────────────────────────────
  DateTime _selectedDate = DateTime.now();
  List<({String key, String name})> _sources = [];
  String _sourceKey = '';
  String _selectedStageKey = LeadStagesService.instance.defaultKey;
  int _rating = 0;
  List<String> _campaigns = [];
  String _campaign = '';
  List<CustomFieldDef> _customFields = [];
  final Map<String, String> _customValues = {};
  final Map<String, TextEditingController> _customControllers = {};
  final _noteController = TextEditingController();

  // ─── Photos ────────────────────────────────────────────────────────
  final ImagePicker _picker = ImagePicker();
  final List<LeadImageData> _selectedVisitImages = [];
  /// photos the lead already has (web links); removing one here removes it from the lead
  List<String> _keptImages = [];

  @override
  void initState() {
    super.initState();
    final l = widget.existing;
    if (l != null) {
      _nameController.text = l.name;
      _companyController.text = l.company;
      _phoneController.text = l.phone;
      _emailController.text = l.email;
      _websiteController.text = l.website;
      _gstController.text = l.gst;
      _latLongController.text = l.latLong;
      _addressController.text = l.address;
      _cityController.text = l.city;
      _stateController.text = l.state;
      _pincodeController.text = l.pincode;
      _countryController.text = l.country;
      _showAddressDetails = [l.address, l.city, l.state, l.pincode].any((e) => e.trim().isNotEmpty);
      _selectedStaff = l.staffName;
      _selectedDate = l.date;
      _sourceKey = l.sourceCode;
      _selectedStageKey = l.stageCode;
      _rating = l.rating;
      _campaign = l.campaign;
      _noteController.text = l.note;
      _keptImages = List<String>.from(l.visitImages);
    } else {
      _retrieveLostData();
    }
    _loadLists();
  }

  /// Every pick-list comes from the same tables the web portal uses
  Future<void> _loadLists() async {
    final results = await Future.wait([
      CrmListsService.staff(),
      CrmListsService.leadSources(),
      CrmListsService.campaigns(),
      CrmListsService.customFields('lead', skip: const ['reference', 'note', 'image']),
      CrmListsService.phoneOptional(),
    ]);
    if (!mounted) return;
    final staff = results[0] as List<String>;
    final sources = results[1] as ({List<({String key, String name})> items, String defaultKey});
    final campaigns = results[2] as List<String>;
    final fields = results[3] as List<CustomFieldDef>;
    setState(() {
      _staffList = staff;
      // an edited lead keeps a staff member who has since left; a new lead starts with the signed-in person
      if (_isEdit) {
        if (_selectedStaff.isNotEmpty && !_staffList.contains(_selectedStaff)) _staffList = [_selectedStaff, ..._staffList];
      } else {
        _selectedStaff = CrmListsService.defaultStaff(staff);
      }
      _sources = sources.items;
      if (_isEdit) {
        if (_sourceKey.isNotEmpty && !_sources.any((s) => s.key == _sourceKey)) {
          _sources = [..._sources, (key: _sourceKey, name: _sourceKey)];
        }
      } else {
        _sourceKey = sources.defaultKey;
      }
      _campaigns = campaigns;
      if (_campaign.isNotEmpty && !_campaigns.contains(_campaign)) _campaigns = [..._campaigns, _campaign];
      _customFields = fields;
      for (final f in fields) {
        final v = (widget.existing?.customFields[f.key] ?? '').toString();
        _customValues[f.key] = v;
        if (!_isChoiceField(f)) _customControllers[f.key] = TextEditingController(text: v);
      }
      _phoneOptional = results[4] as bool;
    });
  }

  bool _isChoiceField(CustomFieldDef f) =>
      (f.type == 'dropdown' || f.type == 'checkboxes' || f.type == 'radiobuttons') && f.options.isNotEmpty;

  /// Recover photos if Android OS killed the activity while camera was active
  Future<void> _retrieveLostData() async {
    try {
      final LostDataResponse response = await _picker.retrieveLostData();
      if (response.isEmpty) return;
      if (response.file != null) {
        final bytes = await response.file!.readAsBytes();
        if (mounted) {
          setState(() {
            _selectedVisitImages.add(LeadImageData(
              path: response.file!.path,
              bytes: bytes,
            ));
          });
        }
      }
    } catch (_) {}
  }

  @override
  void dispose() {
    for (final c in [
      _nameController,
      _companyController,
      _phoneController,
      _emailController,
      _websiteController,
      _gstController,
      _latLongController,
      _addressController,
      _cityController,
      _stateController,
      _pincodeController,
      _countryController,
      _noteController,
      ..._customControllers.values,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  String get _title => _isEdit ? 'Edit Lead #${widget.existing!.leadNumber}' : 'Add Lead';

  @override
  Widget build(BuildContext context) {
    final allowed = _isEdit ? RolePermissionService.instance.canEditLead : RolePermissionService.instance.canAddLead;
    if (!allowed) {
      return Scaffold(
        appBar: AppBar(
          backgroundColor: _kPrimaryBlue,
          leading: IconButton(
            icon: const Icon(Icons.arrow_back, color: Colors.white),
            onPressed: () => Navigator.of(context).maybePop(),
          ),
          title: Text(_title, style: const TextStyle(color: Colors.white)),
        ),
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24.0),
            child: Text(
              'Permission Restricted: You do not have permission to ${_isEdit ? 'edit' : 'add new'} leads. Contact your administrator.',
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 14, color: Colors.black54, fontWeight: FontWeight.w500),
            ),
          ),
        ),
      );
    }

    final page = Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: _kPrimaryBlue,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.of(context).maybePop(),
        ),
        title: Text(
          _title,
          style: const TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w600),
          overflow: TextOverflow.ellipsis,
        ),
      ),
      body: Column(
        children: [
          _buildStepIndicator(),
          Expanded(
            child: Form(
              key: _formKey,
              child: _currentStep == 0 ? _buildContactStep() : _buildLeadStep(),
            ),
          ),
          _buildBottomButton(),
        ],
      ),
    );

    if (_isEdit) {
      return BlocListener<LeadDetailBloc, LeadDetailState>(
        listener: (context, state) {
          if (!_isSaving) return;
          if (state is LeadDetailOperationSuccess) {
            _isSaving = false;
            Navigator.of(context).pop();
          } else if (state is LeadDetailError) {
            setState(() => _isSaving = false);
            _showError(state.message);
          }
        },
        child: page,
      );
    }
    return BlocListener<LeadBloc, LeadState>(
      listener: (context, state) {
        if (state is LeadOperationSuccess) {
          _isSaving = false;
          context.pop();
        } else if (state is LeadError) {
          setState(() => _isSaving = false);
          _showError(state.message);
        }
      },
      child: page,
    );
  }

  void _showError(String message) {
    ScaffoldMessenger.of(context).showSnackBar(AppSnack.bar(content: Text(message), backgroundColor: Colors.red));
  }

  // ─── Step Indicator ────────────────────────────────────────────────
  Widget _buildStepIndicator() {
    final media = MediaQuery.of(context);
    final stepHPad = (media.size.width * 0.1).clamp(16.0, 50.0);
    final stepVPad = (media.size.height * 0.02).clamp(12.0, 20.0);

    return Container(
      color: Colors.white,
      padding: EdgeInsets.symmetric(vertical: stepVPad, horizontal: stepHPad),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _buildStepCircle(0, 'Contact'),
          Expanded(
            child: Container(
              margin: const EdgeInsets.only(top: 15),
              height: 2.5,
              color: _currentStep >= 1 ? _kPrimaryBlue : const Color(0xFFE2E8F0),
            ),
          ),
          _buildStepCircle(1, 'Lead'),
        ],
      ),
    );
  }

  Widget _buildStepCircle(int step, String label) {
    final isPassed = _currentStep > step;
    final isCurrent = _currentStep == step;
    final isActive = _currentStep >= step;
    return GestureDetector(
      onTap: () {
        if (step == 0) {
          setState(() => _currentStep = 0);
        } else {
          _goToNextStep();
        }
      },
      child: Column(
        children: [
          Container(
            width: 32,
            height: 32,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: isActive ? _kPrimaryBlue : const Color(0xFFE2E8F0),
              border: isCurrent ? Border.all(color: _kPrimaryBlue.withValues(alpha: 0.25), width: 3.5) : null,
            ),
            child: Center(
              child: isPassed
                  ? const Icon(Icons.check, size: 16, color: Colors.white)
                  : Text(
                      '${step + 1}',
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: isActive ? Colors.white : const Color(0xFF64748B),
                      ),
                    ),
            ),
          ),
          const SizedBox(height: 6),
          Text(
            label,
            style: TextStyle(
              fontSize: 13,
              fontWeight: isCurrent ? FontWeight.w700 : FontWeight.w500,
              color: isCurrent ? _kPrimaryBlue : const Color(0xFF64748B),
            ),
          ),
        ],
      ),
    );
  }

  // ─── Contact Step (web: Contact Details) ───────────────────────────
  Widget _buildContactStep() {
    final hPad = (MediaQuery.of(context).size.width * 0.05).clamp(14.0, 28.0);

    return SingleChildScrollView(
      padding: EdgeInsets.symmetric(horizontal: hPad, vertical: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _buildLabel('Name', required: true),
          _buildUnderlineField(
            controller: _nameController,
            hint: 'e.g. Rajesh Patel',
            suffixIcon: Icons.person_outline,
            // web rule: a contact name or a company name is needed
            validator: (val) => (val ?? '').trim().isEmpty && _companyController.text.trim().isEmpty
                ? 'Contact Name or Company is required'
                : null,
          ),
          const SizedBox(height: 16),

          _buildLabel('Company'),
          _buildUnderlineField(controller: _companyController, hint: 'e.g. Patel Trading Co.'),
          const SizedBox(height: 16),

          _buildLabel('Phone', required: !_phoneOptional),
          _buildUnderlineField(
            controller: _phoneController,
            hint: '9876543210',
            suffixIcon: Icons.phone,
            keyboardType: TextInputType.phone,
            validator: (val) => !_phoneOptional && (val ?? '').trim().isEmpty ? 'Phone number is required' : null,
          ),
          const SizedBox(height: 16),

          _buildLabel('Email'),
          _buildUnderlineField(
            controller: _emailController,
            hint: 'name@example.com',
            suffixIcon: Icons.email_outlined,
            keyboardType: TextInputType.emailAddress,
          ),
          const SizedBox(height: 16),

          _buildLabel('Website'),
          _buildUnderlineField(
            controller: _websiteController,
            suffixIcon: Icons.language,
            keyboardType: TextInputType.url,
          ),
          const SizedBox(height: 16),

          _buildLabel('GST No.'),
          _buildUnderlineField(controller: _gstController, capitalize: true),
          const SizedBox(height: 16),

          _buildLabel('Staff'),
          _buildDropdown(
            value: _selectedStaff.isEmpty ? 'Unassigned' : _selectedStaff,
            items: ['Unassigned', ..._staffList],
            onChanged: (val) => setState(() => _selectedStaff = (val == null || val == 'Unassigned') ? '' : val),
            prefixIcon: Icons.badge_outlined,
          ),
          const SizedBox(height: 16),

          _buildLabel('Location (Lat, Long)'),
          _buildUnderlineField(
            controller: _latLongController,
            hint: '22.3039, 70.8022',
            suffixIcon: Icons.location_on_outlined,
            keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true),
          ),
          const SizedBox(height: 24),

          // Address Details (Expandable)
          const Divider(height: 1, color: Color(0xFFE8EAF6)),
          InkWell(
            onTap: () => setState(() => _showAddressDetails = !_showAddressDetails),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 16),
              child: Row(
                children: [
                  Icon(_showAddressDetails ? Icons.remove_circle : Icons.add_circle, color: _kPrimaryBlue, size: 22),
                  const SizedBox(width: 8),
                  const Text(
                    'Address Details',
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: _kPrimaryBlue),
                  ),
                ],
              ),
            ),
          ),
          if (_showAddressDetails) ...[
            const Divider(height: 1, color: Color(0xFFE8EAF6)),
            const SizedBox(height: 12),
            _buildLabel('Address'),
            _buildUnderlineField(controller: _addressController, hint: 'Street, area, landmark', maxLines: 2),
            const SizedBox(height: 12),
            _buildLabel('City'),
            _buildUnderlineField(controller: _cityController),
            const SizedBox(height: 12),
            _buildLabel('State'),
            _buildUnderlineField(controller: _stateController),
            const SizedBox(height: 12),
            _buildLabel('Zip / Pincode'),
            _buildUnderlineField(controller: _pincodeController, keyboardType: TextInputType.number),
            const SizedBox(height: 12),
            _buildLabel('Country'),
            _buildUnderlineField(controller: _countryController),
          ],
          const SizedBox(height: 32),
        ],
      ),
    );
  }

  // ─── Lead Step (web: Lead Details) ─────────────────────────────────
  Widget _buildLeadStep() {
    final screenWidth = MediaQuery.of(context).size.width;
    final hPad = (screenWidth * 0.05).clamp(14.0, 28.0);
    final starSize = (screenWidth * 0.09).clamp(28.0, 38.0);

    return SingleChildScrollView(
      padding: EdgeInsets.symmetric(horizontal: hPad, vertical: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _buildLabel('Date'),
          GestureDetector(
            onTap: _selectDate,
            child: AbsorbPointer(
              child: _buildUnderlineField(
                controller: TextEditingController(text: DateFormat('dd-MMM-yyyy').format(_selectedDate)),
                suffixIcon: Icons.calendar_month,
              ),
            ),
          ),
          const SizedBox(height: 20),

          _buildLabel('Source'),
          const SizedBox(height: 8),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: _sources.map((source) {
                final isSelected = _sourceKey == source.key;
                return Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    label: Text(source.name),
                    selected: isSelected,
                    showCheckmark: false,
                    onSelected: (_) => setState(() => _sourceKey = source.key),
                    selectedColor: _kPrimaryBlue,
                    labelStyle: TextStyle(
                      color: isSelected ? Colors.white : const Color(0xFF424242),
                      fontWeight: isSelected ? FontWeight.w600 : FontWeight.normal,
                      fontSize: 13,
                    ),
                    backgroundColor: const Color(0xFFF5F5F5),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(6),
                      side: BorderSide(color: isSelected ? _kPrimaryBlue : const Color(0xFFE0E0E0)),
                    ),
                  ),
                );
              }).toList(),
            ),
          ),
          const SizedBox(height: 20),

          _buildLabel('Stage'),
          const SizedBox(height: 8),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: LeadStagesService.instance.stages.map((stage) {
                final isSelected = _selectedStageKey == stage.key;
                return Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: GestureDetector(
                    onTap: () => setState(() => _selectedStageKey = stage.key),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                      decoration: BoxDecoration(
                        color: isSelected ? stage.color : stage.background,
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(color: stage.color.withValues(alpha: 0.4), width: 1),
                      ),
                      child: Text(
                        stage.name,
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: isSelected ? Colors.white : stage.color,
                        ),
                      ),
                    ),
                  ),
                );
              }).toList(),
            ),
          ),
          const SizedBox(height: 20),

          _buildLabel('Rating'),
          const SizedBox(height: 8),
          Row(
            children: List.generate(5, (index) {
              return GestureDetector(
                // tapping the current rating again clears it (same as the web)
                onTap: () => setState(() => _rating = _rating == index + 1 ? 0 : index + 1),
                child: Padding(
                  padding: const EdgeInsets.only(right: 4),
                  child: Icon(
                    index < _rating ? Icons.star : Icons.star_border,
                    size: starSize,
                    color: index < _rating ? const Color(0xFFFFC107) : Colors.grey[400],
                  ),
                ),
              );
            }),
          ),
          const SizedBox(height: 20),

          if (_campaigns.isNotEmpty) ...[
            _buildLabel('Campaign'),
            _buildDropdown(
              value: _campaign.isEmpty ? 'Please Select' : _campaign,
              items: ['Please Select', ..._campaigns],
              onChanged: (val) => setState(() => _campaign = (val == null || val == 'Please Select') ? '' : val),
              prefixIcon: Icons.campaign_outlined,
            ),
            const SizedBox(height: 20),
          ],

          for (final f in _customFields) ...[
            _buildCustomField(f),
            const SizedBox(height: 20),
          ],

          _buildLabel('Note'),
          _buildUnderlineField(controller: _noteController, hint: 'e.g. REI EXPO', maxLines: 3),
          const SizedBox(height: 24),

          _buildLabel('Visit Image'),
          const SizedBox(height: 8),
          _buildImageThumbnailsRow(),
          const SizedBox(height: 32),
        ],
      ),
    );
  }

  // ─── The company's own lead fields (web: Settings > Custom Fields > Lead) ───
  Widget _buildCustomField(CustomFieldDef f) {
    final label = _buildLabel(f.label, required: f.required);
    final value = _customValues[f.key] ?? '';

    if (_isChoiceField(f)) {
      final many = f.type == 'checkboxes' || (f.type == 'dropdown' && f.multiple);
      if (f.type == 'dropdown' && !many) {
        final opts = [...f.options, if (value.isNotEmpty && !f.options.contains(value)) value];
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            label,
            _buildDropdown(
              value: value.isEmpty ? 'Please Select' : value,
              items: ['Please Select', ...opts],
              onChanged: (v) => setState(() => _customValues[f.key] = (v == null || v == 'Please Select') ? '' : v),
            ),
          ],
        );
      }
      final selected = value.isEmpty ? <String>[] : value.split(', ');
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          label,
          const SizedBox(height: 4),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: f.options.map((o) {
              final on = selected.contains(o);
              return ChoiceChip(
                label: Text(o),
                selected: on,
                showCheckmark: many,
                checkmarkColor: Colors.white,
                selectedColor: _kPrimaryBlue,
                backgroundColor: const Color(0xFFF5F5F5),
                labelStyle: TextStyle(color: on ? Colors.white : const Color(0xFF424242), fontSize: 13),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(6),
                  side: BorderSide(color: on ? _kPrimaryBlue : const Color(0xFFE0E0E0)),
                ),
                onSelected: (_) => setState(() {
                  if (many) {
                    final next = on ? selected.where((x) => x != o).toList() : [...selected, o];
                    _customValues[f.key] = next.join(', ');
                  } else {
                    _customValues[f.key] = o;
                  }
                }),
              );
            }).toList(),
          ),
        ],
      );
    }

    final controller = _customControllers[f.key]!;
    if (f.type == 'date' || f.type == 'time') {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          label,
          GestureDetector(
            onTap: () => _pickCustomDateTime(f, controller),
            child: AbsorbPointer(
              child: _buildUnderlineField(
                controller: controller,
                suffixIcon: f.type == 'date' ? Icons.calendar_month : Icons.access_time,
              ),
            ),
          ),
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        label,
        _buildUnderlineField(
          controller: controller,
          hint: f.type == 'location' ? 'Latitude, Longitude' : null,
          keyboardType: f.type == 'number' ? const TextInputType.numberWithOptions(decimal: true) : null,
          maxLines: f.type == 'textarea' ? 3 : 1,
          onChanged: (v) => _customValues[f.key] = v,
        ),
      ],
    );
  }

  Future<void> _pickCustomDateTime(CustomFieldDef f, TextEditingController c) async {
    if (f.type == 'date') {
      final d = await showDatePicker(
        context: context,
        initialDate: DateTime.tryParse(c.text) ?? DateTime.now(),
        firstDate: DateTime(2000),
        lastDate: DateTime(2100),
      );
      if (d != null) {
        c.text = DateFormat('yyyy-MM-dd').format(d);
        _customValues[f.key] = c.text;
      }
    } else {
      final t = await showTimePicker(context: context, initialTime: TimeOfDay.now());
      if (t != null) {
        c.text = '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
        _customValues[f.key] = c.text;
      }
    }
  }

  // ─── Photos ────────────────────────────────────────────────────────
  Widget _buildImageThumbnailsRow() {
    Widget thumb(Widget image, VoidCallback onRemove) => Stack(
          children: [
            Container(
              width: 90,
              height: 90,
              margin: const EdgeInsets.only(left: 12),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: const Color(0xFFE0E0E0)),
              ),
              child: ClipRRect(borderRadius: BorderRadius.circular(8), child: image),
            ),
            Positioned(
              top: 4,
              right: 4,
              child: GestureDetector(
                onTap: onRemove,
                child: Container(
                  padding: const EdgeInsets.all(4),
                  decoration: const BoxDecoration(color: Colors.black54, shape: BoxShape.circle),
                  child: const Icon(Icons.close, size: 14, color: Colors.white),
                ),
              ),
            ),
          ],
        );

    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          _buildImagePicker(),
          for (final url in List<String>.from(_keptImages))
            thumb(
              url.startsWith('http')
                  ? Image.network(url, fit: BoxFit.cover, cacheWidth: 300,
                      errorBuilder: (_, __, ___) => const Icon(Icons.broken_image_outlined, color: Colors.grey))
                  : const Icon(Icons.broken_image_outlined, color: Colors.grey),
              () => setState(() => _keptImages.remove(url)),
            ),
          for (final image in List<LeadImageData>.from(_selectedVisitImages))
            thumb(
              Image.memory(image.bytes, fit: BoxFit.cover, cacheWidth: 300),
              () => setState(() => _selectedVisitImages.remove(image)),
            ),
        ],
      ),
    );
  }

  Widget _buildImagePicker() {
    return Material(
      color: const Color(0xFFF8FAFC),
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: _showImageSourceDialog,
        child: Container(
          width: 90,
          height: 90,
          decoration: BoxDecoration(
            border: Border.all(color: const Color(0xFFCBD5E1), width: 1.2),
            borderRadius: BorderRadius.circular(10),
          ),
          child: const Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(Icons.add_a_photo_outlined, size: 26, color: _kPrimaryBlue),
              SizedBox(height: 4),
              Text(
                'Add Photo',
                style: TextStyle(fontSize: 11, fontWeight: FontWeight.w500, color: Color(0xFF64748B)),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _showImageSourceDialog() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (sheetContext) {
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
                  onTap: () => Navigator.pop(sheetContext, ImageSource.camera),
                ),
                ListTile(
                  leading: const Icon(Icons.photo_library_outlined, color: _kPrimaryBlue),
                  title: const Text('Choose from Gallery'),
                  onTap: () => Navigator.pop(sheetContext, ImageSource.gallery),
                ),
              ],
            ),
          ),
        );
      },
    );
    if (source != null && mounted) {
      await _pickImage(source);
    }
  }

  Future<void> _pickImage(ImageSource source) async {
    try {
      // a smaller photo uploads quickly on mobile data
      final picked = await _picker.pickImage(source: source, maxWidth: 1600, imageQuality: 75);
      if (picked != null) {
        final bytes = await picked.readAsBytes();
        if (mounted) {
          setState(() => _selectedVisitImages.add(LeadImageData(path: picked.path, bytes: bytes)));
        }
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(AppSnack.bar(content: Text('Failed to capture image: $e')));
      }
    }
  }

  // ─── Shared Widgets ────────────────────────────────────────────────
  Widget _buildLabel(String text, {bool required = false}) {
    return Padding(
      padding: const EdgeInsets.only(left: 4, bottom: 4),
      child: RichText(
        text: TextSpan(
          text: text,
          style: const TextStyle(fontSize: 13, color: Color(0xFF9E9E9E), fontWeight: FontWeight.w400),
          children: required ? [const TextSpan(text: ' *', style: TextStyle(color: Colors.red))] : null,
        ),
      ),
    );
  }

  Widget _buildUnderlineField({
    TextEditingController? controller,
    String? hint,
    IconData? suffixIcon,
    TextInputType? keyboardType,
    String? Function(String?)? validator,
    ValueChanged<String>? onChanged,
    int maxLines = 1,
    bool capitalize = false,
  }) {
    return ShakeOnError(child: TextFormField(
      controller: controller,
      keyboardType: maxLines > 1 ? TextInputType.multiline : keyboardType,
      textCapitalization: capitalize ? TextCapitalization.characters : TextCapitalization.none,
      validator: validator,
      onChanged: onChanged,
      maxLines: maxLines,
      minLines: 1,
      style: const TextStyle(fontSize: 16, color: Color(0xFF212121), fontWeight: FontWeight.w500),
      decoration: InputDecoration(
        hintText: hint,
        hintStyle: TextStyle(fontSize: 15, color: Colors.grey[400], fontWeight: FontWeight.w400),
        suffixIcon: suffixIcon != null ? Icon(suffixIcon, color: Colors.grey[400], size: 22) : null,
        filled: false,
        border: const UnderlineInputBorder(borderSide: BorderSide(color: Color(0xFFE0E0E0))),
        enabledBorder: const UnderlineInputBorder(borderSide: BorderSide(color: Color(0xFFE0E0E0))),
        focusedBorder: const UnderlineInputBorder(borderSide: BorderSide(color: _kPrimaryBlue, width: 2)),
        contentPadding: const EdgeInsets.symmetric(horizontal: 6, vertical: 10),
      ),
    ));
  }

  Widget _buildDropdown({
    required String value,
    required List<String> items,
    required ValueChanged<String?> onChanged,
    IconData? prefixIcon,
  }) {
    final effectiveValue = items.contains(value) ? value : (items.isNotEmpty ? items.first : null);

    return Container(
      decoration: BoxDecoration(
        color: const Color(0xFFF8FAFC),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFFCBD5E1), width: 1.2),
      ),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          borderRadius: BorderRadius.circular(12),
          dropdownColor: Colors.white,
          menuMaxHeight: 380,
          value: effectiveValue,
          isExpanded: true,
          icon: const Icon(Icons.keyboard_arrow_down, color: Color(0xFF475569)),
          items: items
              .map((item) => DropdownMenuItem(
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
                  ))
              .toList(),
          onChanged: onChanged,
        ),
      ),
    );
  }

  // ─── Bottom Button ─────────────────────────────────────────────────
  Widget _buildBottomButton() {
    final media = MediaQuery.of(context);
    final hPad = (media.size.width * 0.05).clamp(14.0, 24.0);
    final btnHeight = (media.size.height * 0.06).clamp(46.0, 52.0);

    return Container(
      padding: EdgeInsets.symmetric(horizontal: hPad, vertical: 14),
      decoration: BoxDecoration(
        color: Colors.white,
        boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: 0.05), blurRadius: 10, offset: const Offset(0, -4))],
      ),
      child: SizedBox(
        width: double.infinity,
        height: btnHeight,
        child: ElevatedButton(
          onPressed: _isSaving ? null : (_currentStep == 0 ? _goToNextStep : _saveLead),
          style: ElevatedButton.styleFrom(
            backgroundColor: _kPrimaryBlue,
            foregroundColor: Colors.white,
            disabledBackgroundColor: _kPrimaryBlue.withValues(alpha: 0.6),
            elevation: 0,
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
            textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
          ),
          child: _isSaving
              ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
              : _currentStep == 0
                  ? const Text('Next')
                  : Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        const Icon(Icons.check, size: 20),
                        const SizedBox(width: 8),
                        Text(_isEdit ? 'Update Lead' : 'Save'),
                      ],
                    ),
        ),
      ),
    );
  }

  // ─── Actions ───────────────────────────────────────────────────────
  void _goToNextStep() {
    if (FormReveal.validate(_formKey)) {
      setState(() => _currentStep = 1);
    }
  }

  void _selectDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _selectedDate,
      firstDate: DateTime(2015),
      lastDate: DateTime(2035),
      builder: (context, child) => Theme(
        data: Theme.of(context).copyWith(colorScheme: const ColorScheme.light(primary: _kPrimaryBlue)),
        child: child!,
      ),
    );
    if (picked != null) {
      setState(() => _selectedDate = picked);
    }
  }

  Future<void> _saveLead() async {
    for (final f in _customFields) {
      if (f.required && (_customValues[f.key] ?? '').trim().isEmpty) {
        _showError('Please fill ${f.label}.');
        return;
      }
    }

    final phone = _phoneController.text.trim();
    final existing = widget.existing;
    setState(() => _isSaving = true);

    // same rule as the web portal: one mobile number = one lead / customer
    // (an old lead keeps its number; only a new or changed number is checked)
    if (phone.isNotEmpty && (existing == null || phone != existing.phone.trim())) {
      final owner = await CrmListsService.phoneOwner(phone, excludeLeadId: existing?.id);
      if (!mounted) return;
      if (owner != null) {
        setState(() => _isSaving = false);
        _showError('This mobile number is already used by $owner. One number can have only one lead / customer.');
        return;
      }
    }

    // photos go to the shared file store first, so the lead saves their web links
    final images = <String>[..._keptImages];
    try {
      for (final img in _selectedVisitImages) {
        images.add(await CrmListsService.uploadLeadImage(img.bytes, img.path.split('/').last));
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _isSaving = false);
      _showError('Could not upload the photo. Please check the internet and try again.');
      return;
    }
    if (!mounted) return;

    final name = _nameController.text.trim();
    final company = _companyController.text.trim();
    final custom = <String, dynamic>{
      ...?existing?.customFields,
      for (final f in _customFields) f.key: (_customValues[f.key] ?? '').trim(),
    };
    final data = <String, dynamic>{
      'staffName': _selectedStaff,
      'name': name.isNotEmpty ? name : company,
      'company': company,
      'phone': phone,
      'email': _emailController.text.trim(),
      'website': _websiteController.text.trim(),
      'gst': _gstController.text.trim().toUpperCase(),
      'latLong': _latLongController.text.trim(),
      'address': _addressController.text.trim(),
      'city': _cityController.text.trim(),
      'state': _stateController.text.trim(),
      'pincode': _pincodeController.text.trim(),
      'country': _countryController.text.trim(),
      'date': _selectedDate,
      'sourceKey': _sourceKey,
      'stageKey': _selectedStageKey,
      'rating': _rating,
      'campaign': _campaign,
      'customFields': custom,
      'note': _noteController.text.trim(),
      'visitImages': images,
    };

    if (existing != null) {
      context.read<LeadDetailBloc>().add(UpdateLeadStageEvent(existing.id, data));
    } else {
      context.read<LeadBloc>().add(CreateLeadEvent(data));
    }
  }
}
