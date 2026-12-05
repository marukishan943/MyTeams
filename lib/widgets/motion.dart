import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:intl/intl.dart';

/// Small, quiet animations used across the app (200–300 ms). All of them switch off when the phone's
/// "remove animations" accessibility setting is on.
class Motion {
  Motion._();
  static const fast = Duration(milliseconds: 180);
  static const normal = Duration(milliseconds: 260);
  static const curve = Curves.easeOutCubic;

  static bool reduced(BuildContext context) => MediaQuery.maybeDisableAnimationsOf(context) ?? false;
}

/// Fades and rises its child into place once, when it first appears. [delay] staggers a group.
class FadeSlideIn extends StatefulWidget {
  final Widget child;
  final Duration delay;
  final Duration duration;
  /// how far it rises, in pixels
  final double offset;
  /// set for list rows (e.g. 'lead-' + the lead id): the row animates only the first time it appears
  final Object? onceKey;
  const FadeSlideIn(
      {super.key, required this.child, this.delay = Duration.zero, this.duration = Motion.normal, this.offset = 14, this.onceKey});

  /// stagger helper: [index] × [step], capped so long lists do not wait
  static Duration stagger(int index, {int stepMs = 40, int maxIndex = 10}) =>
      index > maxIndex ? Duration.zero : Duration(milliseconds: index * stepMs);

  /// rows already shown once (by [onceKey]): they do not animate again when scrolled back into view
  static final Set<Object> _seen = {};

  @override
  State<FadeSlideIn> createState() => _FadeSlideInState();
}

class _FadeSlideInState extends State<FadeSlideIn> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: widget.duration);
  late final Animation<double> _a = CurvedAnimation(parent: _c, curve: Motion.curve);
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    final seenBefore = widget.onceKey != null && !FadeSlideIn._seen.add(widget.onceKey!);
    if (Motion.reduced(context) || seenBefore) {
      _c.value = 1;
    } else if (widget.delay == Duration.zero) {
      _c.forward();
    } else {
      Future.delayed(widget.delay, () {
        if (mounted) _c.forward();
      });
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _a,
      child: widget.child,
      builder: (_, child) => Opacity(
        opacity: _a.value,
        child: Transform.translate(offset: Offset(0, widget.offset * (1 - _a.value)), child: child),
      ),
    );
  }
}

/// Shrinks its child very slightly while a finger is on it, so a tap feels registered.
/// It only listens: the child's own InkWell / onTap still handles the tap.
class PressScale extends StatefulWidget {
  final Widget child;
  final double scale;
  const PressScale({super.key, required this.child, this.scale = 0.97});

  @override
  State<PressScale> createState() => _PressScaleState();
}

class _PressScaleState extends State<PressScale> {
  bool _down = false;

  void _set(bool v) {
    if (_down != v && mounted) setState(() => _down = v);
  }

  @override
  Widget build(BuildContext context) {
    if (Motion.reduced(context)) return widget.child;
    return Listener(
      onPointerDown: (_) => _set(true),
      onPointerUp: (_) => _set(false),
      onPointerCancel: (_) => _set(false),
      child: AnimatedScale(
        scale: _down ? widget.scale : 1,
        duration: const Duration(milliseconds: 120),
        curve: Curves.easeOut,
        child: widget.child,
      ),
    );
  }
}

/// A count badge whose number pops (scale + fade) when it changes.
class PopNumber extends StatelessWidget {
  final String text;
  final TextStyle? style;
  const PopNumber(this.text, {super.key, this.style});

  @override
  Widget build(BuildContext context) {
    return AnimatedSwitcher(
      duration: Motion.reduced(context) ? Duration.zero : Motion.fast,
      transitionBuilder: (child, a) => ScaleTransition(
        scale: Tween(begin: 0.6, end: 1.0).animate(CurvedAnimation(parent: a, curve: Curves.easeOutBack)),
        child: FadeTransition(opacity: a, child: child),
      ),
      child: Text(text, key: ValueKey(text), style: style),
    );
  }
}

/// A number that counts up quickly to its value when it appears or changes (Stats totals).
class CountUp extends StatelessWidget {
  final num value;
  final TextStyle? style;
  /// formats the running number, e.g. ₹ and Indian grouping; default: whole number with grouping
  final String Function(num v)? format;
  final Duration duration;
  final TextAlign? textAlign;
  final int? maxLines;
  final TextOverflow? overflow;
  const CountUp(this.value,
      {super.key, this.style, this.format, this.duration = const Duration(milliseconds: 700), this.textAlign, this.maxLines, this.overflow});

  static final _int = NumberFormat('#,##,##0', 'en_IN');

  @override
  Widget build(BuildContext context) {
    final f = format ?? (num v) => _int.format(v.round());
    if (Motion.reduced(context)) {
      return Text(f(value), style: style, textAlign: textAlign, maxLines: maxLines, overflow: overflow);
    }
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: value.toDouble()),
      duration: duration,
      curve: Curves.easeOutCubic,
      builder: (_, v, __) => Text(f(v), style: style, textAlign: textAlign, maxLines: maxLines, overflow: overflow),
    );
  }
}

/// Grey placeholder rows that shimmer while a list loads (instead of a spinner in the middle).
class SkeletonList extends StatefulWidget {
  final int count;
  final EdgeInsetsGeometry padding;
  const SkeletonList({super.key, this.count = 6, this.padding = const EdgeInsets.fromLTRB(16, 12, 16, 16)});

  @override
  State<SkeletonList> createState() => _SkeletonListState();
}

class _SkeletonListState extends State<SkeletonList> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1300));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!Motion.reduced(context) && !_c.isAnimating) _c.repeat();
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Widget _bar(double w, double h, {double r = 6}) => Container(
        width: w,
        height: h,
        decoration: BoxDecoration(color: const Color(0xFFE5E7EB), borderRadius: BorderRadius.circular(r)),
      );

  Widget _row() => Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: const Color(0xFFF1F5F9)),
        ),
        child: Row(children: [
          _bar(52, 52, r: 12),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              _bar(double.infinity, 14),
              const SizedBox(height: 8),
              FractionallySizedBox(widthFactor: 0.6, child: _bar(double.infinity, 12)),
              const SizedBox(height: 8),
              FractionallySizedBox(widthFactor: 0.35, child: _bar(double.infinity, 12)),
            ]),
          ),
          const SizedBox(width: 12),
          _bar(64, 22, r: 11),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _c,
      builder: (_, child) {
        final t = _c.value;
        return ShaderMask(
          blendMode: BlendMode.srcATop,
          shaderCallback: (rect) => LinearGradient(
            begin: Alignment.centerLeft,
            end: Alignment.centerRight,
            colors: const [Color(0xFFE5E7EB), Color(0xFFF8FAFC), Color(0xFFE5E7EB)],
            stops: [(t - 0.3).clamp(0.0, 1.0), t, (t + 0.3).clamp(0.0, 1.0)],
          ).createShader(rect),
          child: child,
        );
      },
      child: ListView(
        padding: widget.padding,
        physics: const NeverScrollableScrollPhysics(),
        children: [for (var i = 0; i < widget.count; i++) _row()],
      ),
    );
  }
}

/// Tells a [ScrollHideFab] whether to show: hidden while the user scrolls down a list, back on scroll up.
/// Wrap the body in a `NotificationListener` of `UserScrollNotification` that calls [onScroll].
class FabScrollController extends ValueNotifier<bool> {
  FabScrollController() : super(true);

  bool onScroll(UserScrollNotification n) {
    if (n.metrics.axis != Axis.vertical) return false;
    if (n.direction == ScrollDirection.reverse && value) value = false;
    if (n.direction == ScrollDirection.forward && !value) value = true;
    return false;
  }
}

/// The + button that slides away while scrolling down a list and comes back on scroll up.
class ScrollHideFab extends StatelessWidget {
  final FabScrollController controller;
  final Widget child;
  const ScrollHideFab({super.key, required this.controller, required this.child});

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<bool>(
      valueListenable: controller,
      child: child,
      builder: (_, show, child) => AnimatedSlide(
        offset: show ? Offset.zero : const Offset(0, 2),
        duration: Motion.reduced(context) ? Duration.zero : Motion.normal,
        curve: Motion.curve,
        child: AnimatedOpacity(
          opacity: show ? 1 : 0,
          duration: Motion.reduced(context) ? Duration.zero : Motion.fast,
          child: IgnorePointer(ignoring: !show, child: child),
        ),
      ),
    );
  }
}
