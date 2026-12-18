# Filters, procedures and macros

Filters select tiddlers: `[tag[Habit]sort[title]]`, `[!is[system]days:modified[-1]]`,
`[all[shadows+tiddlers]prefix[$:/plugins/user/]]`, `[<currentTiddler>get[status]]`.

Wikitext procedures (prefer over JS macros):

    \procedure habit-row(title)
    <tr><td><$link to=<<title>>/></td><td><$checkbox tiddler=<<title>> field="done" checked="yes" unchecked="no"/></td></tr>
    \end

Global procedures: put them in an inner tiddler tagged `$:/tags/Global`.

A JS filter operator module (`module-type: filteroperator`):

    exports.overdue = function (source, operator, options) {
      var results = [], today = $tw.utils.stringifyDate(new Date()).slice(0, 8);
      source(function (tiddler, title) {
        if (tiddler && tiddler.fields.due && tiddler.fields.due < today) results.push(title);
      });
      return results;
    };

Use it as `[tag[Task]overdue[]]`.
