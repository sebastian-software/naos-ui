//! Client DOM construction: the generator records [`DomOp`]s in document
//! order, and [`dom_build_lines`] folds them into nested `__naosEl()` calls.

use std::collections::BTreeMap;

use super::{ControlContainer, ElementNamespace, escape_js_string, set_attribute_statement};

/// Longest call that stays on one line of the generated module.
const MAX_INLINE_CALL: usize = 100;

/// One step of building a component's or list row's DOM. `variable` names a
/// node within one build; it reaches the output only where a statement needs it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum DomOp {
    Element {
        variable: String,
        tag: String,
        namespace: ElementNamespace,
    },
    /// A control-flow or list container (see [`ControlContainer`]).
    Control {
        variable: String,
        container: ControlContainer,
        control: Option<&'static str>,
    },
    /// `literal` is a JavaScript string literal.
    Text { variable: String, literal: String },
    /// `target` is a node variable or, for nodes built elsewhere, any
    /// expression. `value` is a JavaScript string literal.
    Attribute {
        target: String,
        name: String,
        value: String,
        namespace: Option<&'static str>,
    },
    /// `this.#field = variable;`
    Field { field: String, variable: String },
    /// `parent` is a node variable, a `<template>`'s `variable.content`, or
    /// any other expression.
    Append { parent: String, child: DomChild },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum DomChild {
    Node(String),
    /// A JavaScript expression that evaluates to a node.
    Expression(String),
}

impl DomOp {
    pub(super) fn append_node(parent: &str, child: &str) -> Self {
        Self::Append {
            parent: parent.to_owned(),
            child: DomChild::Node(child.to_owned()),
        }
    }

    pub(super) fn field(field: &str, variable: &str) -> Self {
        Self::Field {
            field: field.to_owned(),
            variable: variable.to_owned(),
        }
    }

    pub(super) fn text(variable: &str, literal: &str) -> Self {
        Self::Text {
            variable: variable.to_owned(),
            literal: literal.to_owned(),
        }
    }

    /// Whether this creates an element, or a static tree of them.
    pub(super) fn adds_elements(&self) -> bool {
        matches!(
            self,
            Self::Element { .. }
                | Self::Append {
                    child: DomChild::Expression(_),
                    ..
                }
        )
    }

    pub(super) fn control(
        variable: &str,
        container: ControlContainer,
        control: Option<&'static str>,
    ) -> Self {
        Self::Control {
            variable: variable.to_owned(),
            container,
            control,
        }
    }
}

enum Kind<'a> {
    Element {
        tag: &'a str,
        namespace: ElementNamespace,
    },
    Control {
        container: ControlContainer,
        control: Option<&'static str>,
    },
    Text {
        literal: &'a str,
    },
    /// Created by an earlier build.
    Existing,
}

struct Node<'a> {
    kind: Kind<'a>,
    fields: Vec<&'a str>,
    attributes: Vec<(&'a str, &'a str)>,
    /// The first namespaced attribute and every attribute after it.
    namespaced: Vec<(&'a str, &'a str, Option<&'static str>)>,
    children: Vec<&'a DomChild>,
    /// Children of a `<template>` element's `content`.
    content: Vec<&'a DomChild>,
}

impl<'a> Node<'a> {
    fn new(kind: Kind<'a>) -> Self {
        Self {
            kind,
            fields: Vec::new(),
            attributes: Vec::new(),
            namespaced: Vec::new(),
            children: Vec::new(),
            content: Vec::new(),
        }
    }

    fn is_custom_element(&self) -> bool {
        matches!(
            self.kind,
            Kind::Element {
                tag,
                namespace: ElementNamespace::Html,
            } if tag.contains('-')
        )
    }
}

/// Renders `ops` as JavaScript statements. Fields for which `elided` returns
/// true get no assignment.
pub(super) fn dom_build_lines(ops: &[DomOp], elided: impl Fn(&str) -> bool) -> Vec<String> {
    let (build, statements) = Build::collect(ops, false, elided);
    build.into_lines(&statements)
}

/// Renders `ops` as statements that fill the element `root`, which an earlier
/// build created and `expression` finds.
pub(super) fn branch_build_lines(
    ops: &[DomOp],
    root: &str,
    expression: &str,
    elided: impl Fn(&str) -> bool,
) -> Vec<String> {
    let (mut build, statements) = Build::collect_into(Some(root), ops, false, elided);
    let Some(node) = build.nodes.remove(root) else {
        return Vec::new();
    };
    let fill = build.constructs_siblings(&node.children);
    let mut arguments = build.children(&node.children, fill);
    if fill {
        arguments.insert(0, expression.to_owned());
        build.push_call("__naosFill(", &arguments, ");");
    } else {
        build.push_call(&format!("{expression}.append("), &arguments, ");");
    }
    build.into_lines(&statements)
}

/// Renders the detached tree under `root` as the expression that creates it.
/// `inert` creates its HTML elements in the inert document, where custom
/// elements do not upgrade.
pub(super) fn dom_expression(ops: &[DomOp], inert: bool, root: &str) -> String {
    let (mut build, _) = Build::collect(ops, inert, |_| false);
    build.child(&DomChild::Node(root.to_owned()))
}

struct Build<'a> {
    nodes: BTreeMap<&'a str, Node<'a>>,
    inert: bool,
    lines: Vec<String>,
}

impl<'a> Build<'a> {
    /// Gathers the created nodes, and the ops that act on anything else in
    /// their original order.
    fn collect(
        ops: &'a [DomOp],
        inert: bool,
        elided: impl Fn(&str) -> bool,
    ) -> (Self, Vec<&'a DomOp>) {
        Self::collect_into(None, ops, inert, elided)
    }

    /// `collect()` for ops that also add children to `existing`.
    fn collect_into(
        existing: Option<&'a str>,
        ops: &'a [DomOp],
        inert: bool,
        elided: impl Fn(&str) -> bool,
    ) -> (Self, Vec<&'a DomOp>) {
        let mut nodes: BTreeMap<&str, Node<'_>> = existing
            .map(|variable| (variable, Node::new(Kind::Existing)))
            .into_iter()
            .collect();
        let mut statements = Vec::new();
        for op in ops {
            let (variable, kind) = match op {
                DomOp::Element {
                    variable,
                    tag,
                    namespace,
                } => (
                    variable,
                    Kind::Element {
                        tag,
                        namespace: *namespace,
                    },
                ),
                DomOp::Control {
                    variable,
                    container,
                    control,
                } => (
                    variable,
                    Kind::Control {
                        container: *container,
                        control: *control,
                    },
                ),
                DomOp::Text { variable, literal } => (variable, Kind::Text { literal }),
                DomOp::Attribute {
                    target,
                    name,
                    value,
                    namespace,
                } => {
                    match nodes.get_mut(target.as_str()) {
                        Some(node) if namespace.is_none() && node.namespaced.is_empty() => {
                            node.attributes.push((name, value));
                        }
                        Some(node) => node.namespaced.push((name, value, *namespace)),
                        None => statements.push(op),
                    }
                    continue;
                }
                DomOp::Field { field, variable } => {
                    if elided(field) {
                        continue;
                    }
                    match nodes.get_mut(variable.as_str()) {
                        Some(node) => node.fields.push(field),
                        None => statements.push(op),
                    }
                    continue;
                }
                DomOp::Append { parent, child } => {
                    if let Some(node) = nodes.get_mut(parent.as_str()) {
                        node.children.push(child);
                    } else if let Some(node) = parent
                        .strip_suffix(".content")
                        .and_then(|template| nodes.get_mut(template))
                    {
                        node.content.push(child);
                    } else {
                        statements.push(op);
                    }
                    continue;
                }
            };
            nodes.insert(variable, Node::new(kind));
        }
        let build = Self {
            nodes,
            inert,
            lines: Vec::new(),
        };
        (build, statements)
    }

    /// The lines so far, followed by `statements`.
    fn into_lines(mut self, statements: &[&DomOp]) -> Vec<String> {
        for op in statements {
            match op {
                DomOp::Attribute {
                    target,
                    name,
                    value,
                    namespace,
                } => {
                    let line = set_attribute_statement(target, name, value, *namespace);
                    self.lines.push(line);
                }
                DomOp::Field { field, variable } => {
                    self.lines.push(format!("this.#{field} = {variable};"));
                }
                DomOp::Append { parent, child } => {
                    let child = self.child(child);
                    self.push_call(&format!("{parent}.append("), &[child], ");");
                }
                DomOp::Element { .. } | DomOp::Control { .. } | DomOp::Text { .. } => {}
            }
        }
        self.lines
    }

    /// Whether creating the node behind `child` runs a custom element's
    /// constructor.
    fn constructs(&self, child: &DomChild) -> bool {
        if self.inert {
            return false;
        }
        let DomChild::Node(variable) = child else {
            return false;
        };
        self.nodes.get(variable.as_str()).is_some_and(|node| {
            node.is_custom_element()
                || node
                    .children
                    .iter()
                    .chain(&node.content)
                    .any(|child| self.constructs(child))
        })
    }

    fn constructs_siblings(&self, children: &[&DomChild]) -> bool {
        let constructing = children.iter().filter(|child| self.constructs(child));
        constructing.count() > 1
    }

    /// Renders `children`. `lazy` turns those that run a constructor into
    /// functions, which `__naosFill()` calls in turn.
    fn children(&mut self, children: &[&DomChild], lazy: bool) -> Vec<String> {
        children
            .iter()
            .map(|child| {
                if lazy && self.constructs(child) {
                    format!("() => {}", self.child(child))
                } else {
                    self.child(child)
                }
            })
            .collect()
    }

    /// The expression that creates one child with everything in it.
    fn child(&mut self, child: &DomChild) -> String {
        let variable = match child {
            DomChild::Expression(expression) => return expression.clone(),
            DomChild::Node(variable) => variable.as_str(),
        };
        let Some(node) = self.nodes.remove(variable) else {
            return variable.to_owned();
        };
        // Arguments run before the call they belong to, but constructors and
        // attribute reactions of custom elements can see the ones created
        // before them. Where that shows what is already in this element, it
        // comes first and appends every such child before it creates the next.
        let is_custom = !self.inert && node.is_custom_element();
        let fill = is_custom && node.children.iter().any(|child| self.constructs(child))
            || self.constructs_siblings(&node.children);
        let fill_content = self.constructs_siblings(&node.content);
        let children = self.children(&node.children, fill);
        let mut expression = if fill {
            let element = self.creation(&node, Vec::new());
            call_with("__naosFill(", element, children)
        } else {
            self.creation(&node, children)
        };
        if !node.namespaced.is_empty() {
            let attributes = node
                .namespaced
                .iter()
                .map(|(name, value, namespace)| {
                    let namespace = namespace
                        .map_or_else(|| "0".to_owned(), |namespace| format!("\"{namespace}\""));
                    format!("{namespace}, \"{}\", {value}", escape_js_string(name))
                })
                .collect();
            expression = call_with("__naosSetAttrsNS(", expression, attributes);
        }
        if !node.content.is_empty() {
            let content = self.children(&node.content, fill_content);
            expression = call_with("__naosFillContent(", expression, content);
        }
        let fields = node
            .fields
            .iter()
            .map(|field| format!("this.#{field} = "))
            .collect::<String>();
        fields + &expression
    }

    fn creation(&self, node: &Node<'_>, children: Vec<String>) -> String {
        let attributes = if node.attributes.is_empty() {
            "0".to_owned()
        } else {
            let pairs = node
                .attributes
                .iter()
                .map(|(name, value)| format!("\"{}\", {value}", escape_js_string(name)))
                .collect::<Vec<_>>();
            format!("[{}]", pairs.join(", "))
        };
        let (helper, mut arguments) = match node.kind {
            Kind::Text { literal } => {
                // Only a parent's child list turns a string into a text node.
                return if node.fields.is_empty() {
                    literal.to_owned()
                } else if literal == "\"\"" {
                    "__naosText()".to_owned()
                } else {
                    format!("__naosText({literal})")
                };
            }
            // Only its children are rendered.
            Kind::Existing => return String::new(),
            Kind::Element { tag, namespace } => {
                let helper = match namespace {
                    ElementNamespace::Svg => "__naosSvgEl",
                    ElementNamespace::MathMl => "__naosMathEl",
                    ElementNamespace::Html if self.inert => "__naosInertEl",
                    ElementNamespace::Html => "__naosEl",
                };
                (
                    helper,
                    vec![format!("\"{}\"", escape_js_string(tag)), attributes],
                )
            }
            Kind::Control { container, control } if container.is_svg() => {
                let attributes = control.map_or_else(
                    || "0".to_owned(),
                    |control| format!("[\"data-naos-control\", \"{control}\"]"),
                );
                (
                    "__naosSvgEl",
                    vec![format!("\"{}\"", container.tag_name()), attributes],
                )
            }
            Kind::Control { control, .. } => (
                "__naosControl",
                vec![control.map_or_else(|| "0".to_owned(), |control| format!("\"{control}\""))],
            ),
        };
        if children.is_empty() && arguments.last().is_some_and(|last| last == "0") {
            arguments.pop();
        }
        arguments.extend(children);
        call(&format!("{helper}("), &arguments, ")")
    }

    fn push_call(&mut self, open: &str, arguments: &[String], close: &str) {
        self.lines.push(call(open, arguments, close));
    }
}

fn call_with(open: &str, first: String, mut rest: Vec<String>) -> String {
    rest.insert(0, first);
    call(open, &rest, ")")
}

/// `open` + arguments + `close`, with one argument per line once it gets long.
/// A generated line break never falls inside an argument.
fn call(open: &str, arguments: &[String], close: &str) -> String {
    let inline = arguments.join(", ");
    if !inline.contains('\n') && open.len() + inline.len() + close.len() <= MAX_INLINE_CALL {
        return format!("{open}{inline}{close}");
    }
    format!(
        "{open}\n{}\n{close}",
        arguments
            .iter()
            .map(|argument| indent(argument))
            .collect::<Vec<_>>()
            .join(",\n")
    )
}

/// Indents every line. Generated string literals escape their line breaks, so
/// only template literals of static subtrees could span lines; those come as
/// a [`DomChild::Expression`] and keep their text because their breaks are
/// escaped as well.
fn indent(argument: &str) -> String {
    argument
        .lines()
        .map(|line| format!("  {line}"))
        .collect::<Vec<_>>()
        .join("\n")
}
